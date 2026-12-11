import type { WebSocket } from "ws";
import type { AppConfig } from "../config.js";
import type { SwitchboardEventBus } from "../events/eventBus.js";
import { getToolsForExtension } from "../llm/tools.js";
import { sanitizeSpokenText, StreamingTokenSanitizer } from "../llm/tokenSanitizer.js";
import type { LlmAdapter, LlmMessage, ToolExecutionResult } from "../llm/types.js";
import type { SwitchboardStore } from "../storage/store.js";
import {
  buildCharacterSystemPrompt,
  CHARACTERS,
  CLUES,
  CRIME_SCENE_AREAS,
  evaluateAccusation,
  isValidExtension,
  SWITCHBOARD_LOG,
} from "../story/caseData.js";
import type {
  CallerCaseState,
  EntryMode,
  ExtensionId,
  SupportedLanguageCode,
} from "../types/game.js";
import type {
  ConfigMessage,
  DtmfMessage,
  InboundRelayMessage,
  InfoMessage,
  InterruptMessage,
  OutboundRelayMessage,
  PromptMessage,
  SetupMessage,
} from "../types/twilio.js";
import { sendCaseDossierSms, triggerOutboundInformantCall } from "./client.js";
import { validateOutboundDestination } from "./security.js";
import { buildWelcomeGreeting } from "./twiml.js";

export interface RelaySessionDeps {
  ws: WebSocket;
  config: AppConfig;
  store: SwitchboardStore;
  llm: LlmAdapter;
  eventBus: SwitchboardEventBus;
  isSimulator: boolean;
  /** Override silence timer in ms (primarily for fast automated tests). */
  silenceTimeoutMs?: number;
}

const DTMF_FLUSH_MS = 1600;
const DEFAULT_SILENCE_TIMEOUT_MS = 25_000;

export class ConversationRelaySession {
  private readonly ws: WebSocket;
  private readonly config: AppConfig;
  private readonly store: SwitchboardStore;
  private readonly llm: LlmAdapter;
  private readonly eventBus: SwitchboardEventBus;
  private readonly isSimulator: boolean;
  private readonly silenceTimeoutMs: number;

  private sessionId = "";
  private callSid = "";
  private callerKey = "";
  private callerPhoneE164: string | null = null;
  private entryMode: EntryMode = "inbound";
  private activeExtension: ExtensionId = "0";
  private activeLanguage: SupportedLanguageCode = "en-US";

  private activeAbortController: AbortController | null = null;
  private activeTurnSeq = 0;
  private inFlightAssistantText = "";
  private inFlightCommitted = false;

  private pendingInterruptContext: { utteranceUntilInterrupt: string } | null = null;
  private lastPromptText = "";
  private lastPromptAt = 0;

  private dtmfBuffer = "";
  private dtmfTimer: NodeJS.Timeout | null = null;

  private silenceTimer: NodeJS.Timeout | null = null;
  private silenceNudgedThisTurn = false;
  private agentSpeaking = false;
  private clientSpeaking = false;
  private mediaPlaying = false;
  private maxDurationTimer: NodeJS.Timeout | null = null;
  private scheduledCallbacks: NodeJS.Timeout[] = [];
  private closed = false;

  constructor(deps: RelaySessionDeps) {
    this.ws = deps.ws;
    this.config = deps.config;
    this.store = deps.store;
    this.llm = deps.llm;
    this.eventBus = deps.eventBus;
    this.isSimulator = deps.isSimulator;
    this.silenceTimeoutMs = deps.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;

    this.ws.on("message", (raw) => {
      void this.onRawMessage(raw.toString());
    });
    this.ws.on("close", () => {
      this.cleanup();
    });
    this.ws.on("error", (err) => {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey || "unknown",
        sessionId: this.sessionId || undefined,
        kind: "error",
        summary: `WebSocket transport error: ${err.message}`,
      });
    });
  }

  private send(message: OutboundRelayMessage): void {
    if (this.closed || this.ws.readyState !== this.ws.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  private async onRawMessage(raw: string): Promise<void> {
    let msg: InboundRelayMessage;
    try {
      msg = JSON.parse(raw) as InboundRelayMessage;
    } catch {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey || "unknown",
        sessionId: this.sessionId || undefined,
        kind: "error",
        summary: "Received malformed JSON over Conversation Relay WebSocket.",
      });
      return;
    }

    switch (msg.type) {
      case "setup":
        this.handleSetup(msg);
        break;
      case "prompt":
        await this.handlePrompt(msg);
        break;
      case "interrupt":
        this.handleInterrupt(msg);
        break;
      case "dtmf":
        await this.handleDtmf(msg);
        break;
      case "info":
        this.handleInfo(msg);
        break;
      case "error":
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey || "unknown",
          sessionId: this.sessionId || undefined,
          kind: "error",
          summary: `Twilio Conversation Relay error: ${msg.description}`,
        });
        break;
      default:
        break;
    }
  }

  private handleSetup(msg: SetupMessage): void {
    this.sessionId = msg.sessionId || `sim_${Date.now()}`;
    this.callSid = msg.callSid || `CA_SIM_${Date.now()}`;

    const custom = msg.customParameters ?? {};
    const isReconnect = msg.connectionType === "reconnect";

    if (isReconnect) {
      const snapshot = this.store.getSessionSnapshot(this.sessionId);
      if (snapshot) {
        this.callerKey = snapshot.callerKey;
        this.activeExtension = snapshot.activeExtension;
        this.activeLanguage = snapshot.activeLanguage;
        const caseState = this.store.getOrCreateCase(this.callerKey, false);

        // Re-apply the active character's voice/language config immediately after reconnect.
        this.sendVoiceConfig(this.activeExtension, this.activeLanguage);
        this.eventBus.emitCaseState(caseState);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "call_reconnect",
          extension: this.activeExtension,
          characterName: CHARACTERS[this.activeExtension].name,
          summary: `Reconnected WebSocket (attempt #${msg.reconnectAttempt ?? 1}) and restored ${CHARACTERS[this.activeExtension].name} on Ext ${this.activeExtension}.`,
          meta: { reconnectAttempt: msg.reconnectAttempt ?? 1 },
        });
        this.armMaxDurationGuard();
        return;
      }
    }

    this.callerKey =
      custom.callerKey?.trim() ||
      (msg.from && msg.from.trim()) ||
      `session_${this.sessionId.slice(-8)}`;
    this.callerPhoneE164 = /^\+\d{10,15}$/.test(msg.from || "")
      ? msg.from
      : /^\+\d{10,15}$/.test(this.callerKey)
        ? this.callerKey
        : null;

    const rawMode = custom.entryMode;
    this.entryMode =
      rawMode === "webrtc" || rawMode === "outbound-tip" || rawMode === "simulator"
        ? rawMode
        : this.isSimulator
          ? "simulator"
          : "inbound";

    const requestedStart = custom.startingExtension;
    this.activeExtension =
      requestedStart && isValidExtension(requestedStart) ? requestedStart : "0";
    this.activeLanguage = CHARACTERS[this.activeExtension].ttsLanguage;

    const priorStateSnapshot = this.store.getOrCreateCase(this.callerKey, false);
    const caseState = this.store.getOrCreateCase(this.callerKey, true);
    void caseState;
    this.store.setExtensionAndLanguage(
      this.callerKey,
      this.activeExtension,
      this.activeLanguage,
    );
    this.persistSessionSnapshot();

    const updatedState = this.store.getOrCreateCase(this.callerKey, false);
    const opening = buildWelcomeGreeting({
      config: this.config,
      callerKey: this.callerKey,
      caseState: priorStateSnapshot,
      entryMode: this.entryMode,
      startingExtension: this.activeExtension,
      clueHint: custom.clueHint,
    });

    // Record the opening greeting in the live Case Board transcript for both
    // real Twilio calls (where TwiML speaks welcomeGreeting) and the simulator.
    const stateWithOpening = this.store.appendTurn(this.callerKey, {
      role: "assistant",
      content: opening,
      extension: this.activeExtension,
      characterName: CHARACTERS[this.activeExtension].name,
      timestamp: new Date().toISOString(),
      language: this.activeLanguage,
    });

    this.eventBus.emitCaseState(stateWithOpening);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "call_start",
      extension: this.activeExtension,
      characterName: CHARACTERS[this.activeExtension].name,
      summary: `${this.entryMode.toUpperCase()} call connected (${updatedState.displayLabel}, visit #${updatedState.callCount}) on Ext ${this.activeExtension} (${CHARACTERS[this.activeExtension].name}).`,
      meta: {
        callSid: this.callSid,
        entryMode: this.entryMode,
        callCount: updatedState.callCount,
        llmProvider: this.llm.providerName,
      },
    });

    // In local simulator mode (no TwiML welcomeGreeting played by Twilio), send the opening text frame.
    if (this.isSimulator) {
      this.send({ type: "text", token: opening, last: true });
    }

    this.armMaxDurationGuard();
  }

  private async handlePrompt(msg: PromptMessage): Promise<void> {
    if (!this.callerKey) {
      this.callerKey = `anon_${Date.now()}`;
    }

    // Ignore partial/interim speech chunks while waiting for end-of-turn (`last !== false`).
    if (msg.last === false) {
      return;
    }

    const spoken = (msg.voicePrompt || "").trim();
    if (!spoken) return;

    // Drop trailing 1-word STT echo fragments (e.g. "So who do you think did it"
    // immediately followed <900ms later by "it") so they don't abort the real turn.
    const nowMs = Date.now();
    const spokenNorm = spoken.toLowerCase().replace(/[^a-z0-9\s']/g, "").trim();
    const prevWords = this.lastPromptText
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (
      nowMs - this.lastPromptAt < 900 &&
      spokenNorm.length > 0 &&
      !spokenNorm.includes(" ") &&
      prevWords.length > 1 &&
      prevWords[prevWords.length - 1] === spokenNorm
    ) {
      return;
    }
    this.lastPromptText = spoken;
    this.lastPromptAt = nowMs;

    this.clearSilenceTimer();
    this.silenceNudgedThisTurn = false;
    this.clearDtmfBuffer();

    // Cancel any previous turn that hasn't finished streaming.
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }

    const turnSeq = ++this.activeTurnSeq;
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    this.inFlightAssistantText = "";
    this.inFlightCommitted = false;

    const currentChar = CHARACTERS[this.activeExtension];
    const nowIso = new Date().toISOString();

    const stateAfterUser = this.store.appendTurn(this.callerKey, {
      role: "user",
      content: spoken,
      extension: this.activeExtension,
      characterName: currentChar.name,
      timestamp: nowIso,
      language: msg.lang || this.activeLanguage,
    });
    this.eventBus.emitCaseState(stateAfterUser);

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "prompt",
      extension: this.activeExtension,
      characterName: currentChar.name,
      summary: spoken,
      meta: { lang: msg.lang || this.activeLanguage },
    });

    // Automatic Deepgram `transcriptionLanguage="multi"` detection:
    // if caller speaks French to Clara (312), automatically switch her TTS to fr-FR!
    if (
      this.activeExtension === "312" &&
      msg.lang?.toLowerCase().startsWith("fr") &&
      this.activeLanguage !== "fr-FR"
    ) {
      this.switchActiveLanguage("fr-FR", "Deepgram auto-detected French caller speech.");
    }

    const caseState = this.store.getOrCreateCase(this.callerKey, false);
    const interruptCtx = this.pendingInterruptContext;
    this.pendingInterruptContext = null;

    const systemPrompt = buildCharacterSystemPrompt(
      currentChar,
      caseState,
      this.config.voices.provider,
      {
        wasJustInterrupted: Boolean(interruptCtx),
        interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
        entryMode: this.entryMode,
      },
    );

    // Scope chat history to the active extension so models never echo cross-room
    // prefixes and prompt token usage stays compact (cross-room clues & lies are
    // already summarized in the system prompt).
    const recentMessages: LlmMessage[] = caseState.transcript
      .filter((t) => t.extension === this.activeExtension)
      .slice(-8)
      .map((t) => ({
        role: t.role,
        content: t.content,
      }));

    let sentAnyToken = false;
    const sanitizer = new StreamingTokenSanitizer();
    const turnStart = Date.now();

    const emitSanitizedChunk = (rawChunk: string, finalFlush = false): void => {
      const clean = finalFlush ? sanitizer.flush() : sanitizer.push(rawChunk);
      if (!clean) return;
      // Avoid sending pure whitespace before any real words have started.
      if (!sentAnyToken && !clean.trim()) return;
      sentAnyToken = true;
      this.inFlightAssistantText += clean;
      this.send({
        type: "text",
        token: clean,
        last: false,
        interruptible: true,
      });
    };

    try {
      const result = await this.llm.streamReply({
        systemPrompt,
        messages: recentMessages,
        tools: getToolsForExtension(this.activeExtension, this.activeLanguage),
        extension: this.activeExtension,
        activeLanguage: this.activeLanguage,
        wasJustInterrupted: Boolean(interruptCtx),
        interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
        signal: abortController.signal,
        onToken: (token) => {
          if (abortController.signal.aborted || turnSeq !== this.activeTurnSeq) return;
          emitSanitizedChunk(token, false);
        },
        executeTool: async (toolName, args) => {
          if (toolName === "patch_extension") {
            emitSanitizedChunk("", true);
            if (sentAnyToken) {
              // Finalize the outgoing speaker's transition sentence before switching voices.
              this.send({ type: "text", token: "", last: true });
              sentAnyToken = false;
            }
            // Commit outgoing character's spoken transition line BEFORE the new character's greeting
            // so the Case Board transcript always preserves chronological speaking order.
            const transitionText = this.inFlightAssistantText.trim();
            if (!this.inFlightCommitted && transitionText) {
              this.inFlightCommitted = true;
              this.store.appendTurn(this.callerKey, {
                role: "assistant",
                content: transitionText,
                extension: currentChar.extension,
                characterName: currentChar.name,
                timestamp: new Date().toISOString(),
                language: this.activeLanguage,
              });
            }
          }
          return this.executeTool(toolName, args);
        },
      });

      if (turnSeq !== this.activeTurnSeq) return;

      if (!result.aborted) {
        emitSanitizedChunk("", true);
      }

      const cleanFullText =
        this.inFlightAssistantText.trim() || sanitizeSpokenText(result.fullText);

      if (!result.aborted && !result.stoppedByTool) {
        if (sentAnyToken) {
          this.send({ type: "text", token: "", last: true });
        } else if (cleanFullText) {
          this.send({ type: "text", token: cleanFullText, last: true });
        }
      }

      if (!this.inFlightCommitted && cleanFullText && !result.aborted) {
        this.inFlightCommitted = true;
        this.store.appendTurn(this.callerKey, {
          role: "assistant",
          content: cleanFullText,
          extension: currentChar.extension,
          characterName: currentChar.name,
          timestamp: new Date().toISOString(),
          language: this.activeLanguage,
        });
      }

      if (cleanFullText && !result.aborted) {
        this.reconcileSpokenClues(currentChar.extension, cleanFullText);
      }

      const finalState = this.store.getOrCreateCase(this.callerKey, false);
      this.eventBus.emitCaseState(finalState);

      if (!result.aborted) {
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "assistant_turn",
          extension: currentChar.extension,
          characterName: currentChar.name,
          summary: cleanFullText || `(Executed tools: ${result.toolCallsExecuted.join(", ")})`,
          latencyMs: result.firstTokenLatencyMs ?? Date.now() - turnStart,
          meta: {
            tools: result.toolCallsExecuted,
            provider: this.llm.providerName,
            model: this.llm.modelName,
            language: this.activeLanguage,
          },
        });
        // On real Twilio calls, silence watchdog is armed accurately by Twilio's
        // `agentSpeaking: "off"` event; in local simulator mode, arm immediately.
        if (this.isSimulator) {
          this.armSilenceTimer();
        }
      }
    } catch (err) {
      if (abortController.signal.aborted) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "error",
        extension: this.activeExtension,
        summary: `LLM turn error: ${errMsg}`,
      });
      const fallback =
        "Static on the storm line, Detective—say that again for me?";
      this.send({ type: "text", token: fallback, last: true });
      const stateAfterErr = this.store.appendTurn(this.callerKey, {
        role: "assistant",
        content: `${fallback} (Error: ${errMsg})`,
        extension: this.activeExtension,
        characterName: CHARACTERS[this.activeExtension].name,
        timestamp: new Date().toISOString(),
        language: this.activeLanguage,
      });
      this.eventBus.emitCaseState(stateAfterErr);
    } finally {
      if (this.activeAbortController === abortController) {
        this.activeAbortController = null;
      }
    }
  }

  private handleInterrupt(msg: InterruptMessage): void {
    const interruptedText = (msg.utteranceUntilInterrupt || "").trim();
    const durationMs = Number(msg.durationUntilInterruptMs ?? 0);
    const hadActiveStream = Boolean(this.activeAbortController);

    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }

    if (!this.callerKey) return;

    const char = CHARACTERS[this.activeExtension];

    // Ignore phantom 0ms/empty speaker-bleed interrupts after a turn already finished
    // so we don't wipe the character's completed reply or trigger false scolding.
    if (!hadActiveStream && !interruptedText && durationMs < 350) {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "twilio_info",
        extension: this.activeExtension,
        characterName: char.name,
        summary: `Ignored micro-interrupt (${durationMs}ms, empty utterance) on Ext ${this.activeExtension}.`,
      });
      return;
    }

    const effectiveSpoken = interruptedText || this.inFlightAssistantText.trim();

    if (!this.inFlightCommitted && effectiveSpoken) {
      this.inFlightCommitted = true;
      this.store.appendTurn(this.callerKey, {
        role: "assistant",
        content: `${effectiveSpoken} [interrupted by caller]`,
        extension: this.activeExtension,
        characterName: char.name,
        timestamp: new Date().toISOString(),
        interrupted: true,
        language: this.activeLanguage,
      });
    } else if (interruptedText) {
      this.store.replaceLastAssistantTurnOnInterrupt(
        this.callerKey,
        this.activeExtension,
        interruptedText,
      );
    }

    const updated = this.store.recordInterruption(this.callerKey, this.activeExtension);

    // Only instruct the NPC to react to being cut off when a real mid-sentence
    // barge-in occurred (at least ~12 chars spoken or >= 350ms playback).
    if (interruptedText.length >= 12 || durationMs >= 350) {
      this.pendingInterruptContext = {
        utteranceUntilInterrupt: effectiveSpoken || "...",
      };
    }

    this.eventBus.emitCaseState(updated);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "interrupt",
      extension: this.activeExtension,
      characterName: char.name,
      summary: `Caller interrupted ${char.name} at ${durationMs}ms: "${effectiveSpoken || "(early cut-off)"}"`,
      latencyMs: durationMs,
      meta: {
        utteranceUntilInterrupt: effectiveSpoken,
        durationUntilInterruptMs: durationMs,
      },
    });
  }

  private async handleDtmf(msg: DtmfMessage): Promise<void> {
    const digit = (msg.digit || "").trim();
    if (!digit) return;

    this.clearSilenceTimer();
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey || "unknown",
      sessionId: this.sessionId,
      kind: "dtmf",
      extension: this.activeExtension,
      summary: `Keypad digit pressed: ${digit}`,
      meta: { digit, bufferBefore: this.dtmfBuffer },
    });

    // '*' clears any partially dialed extension.
    if (digit === "*") {
      this.clearDtmfBuffer();
      return;
    }

    // Pressing '0' immediately flashes back to Mabel (Switchboard Operator).
    if (digit === "0" && this.dtmfBuffer.length === 0) {
      await this.patchToExtension("0", "Caller flashed 0 on telephone keypad.");
      return;
    }

    if (digit === "#") {
      await this.flushDtmfBuffer();
      return;
    }

    this.dtmfBuffer += digit;

    if (this.dtmfBuffer.length >= 3) {
      await this.flushDtmfBuffer();
      return;
    }

    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
    this.dtmfTimer = setTimeout(() => {
      void this.flushDtmfBuffer();
    }, DTMF_FLUSH_MS);
  }

  private async flushDtmfBuffer(): Promise<void> {
    const code = this.dtmfBuffer;
    this.clearDtmfBuffer();
    if (!code) return;

    if (isValidExtension(code)) {
      await this.patchToExtension(code, `Caller dialed extension ${code} via DTMF.`);
      return;
    }

    const msg = `Extension ${code.split("").join(" ")} isn't plugged in tonight, Detective. Dial two oh four, three twelve, four oh nine, five oh one, or zero for Mabel.`;
    this.send({ type: "text", token: msg, last: true });
  }

  private clearDtmfBuffer(): void {
    this.dtmfBuffer = "";
    if (this.dtmfTimer) {
      clearTimeout(this.dtmfTimer);
      this.dtmfTimer = null;
    }
  }

  private handleInfo(msg: InfoMessage): void {
    const valStr = typeof msg.value === "string" ? msg.value : undefined;
    const summaryDetail = valStr ? `${msg.name}: ${valStr}` : msg.name;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey || "unknown",
      sessionId: this.sessionId,
      kind: "twilio_info",
      extension: this.activeExtension,
      summary: `Twilio info event: ${summaryDetail}`,
      meta: typeof msg.value === "object" && msg.value !== null ? msg.value : { state: msg.value },
    });

    // Twilio Conversation Relay sends `agentSpeaking`, `clientSpeaking`, and `mediaPlaying`
    // with string values "on" / "off". Only arm the silence watchdog once both agent TTS
    // and switchboard ringback media are finished and the caller is silent.
    if (msg.name === "agentSpeaking") {
      this.agentSpeaking = valStr === "on";
      if (this.agentSpeaking) {
        this.clearSilenceTimer();
      } else if (!this.clientSpeaking && !this.mediaPlaying) {
        this.armSilenceTimer();
      }
    } else if (msg.name === "clientSpeaking") {
      this.clientSpeaking = valStr === "on";
      if (this.clientSpeaking) {
        this.clearSilenceTimer();
      }
    } else if (msg.name === "mediaPlaying") {
      this.mediaPlaying = valStr === "on";
      if (this.mediaPlaying) {
        this.clearSilenceTimer();
      }
    }
  }

  /**
   * Executes an LLM tool call against SQLite + live Twilio Conversation Relay controls.
   */
  private async executeTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ToolExecutionResult> {
    const char = CHARACTERS[this.activeExtension];
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "tool_call",
      extension: this.activeExtension,
      characterName: char.name,
      summary: `${char.name} invoked ${toolName}(${JSON.stringify(args)})`,
      meta: { toolName, args },
    });

    switch (toolName) {
      case "patch_extension": {
        const target = String(args.extension ?? "");
        if (!isValidExtension(target)) {
          return {
            ok: false,
            data: {
              error: `Unknown extension '${target}'. Valid extensions: 0, 204, 312, 409, 501.`,
            },
          };
        }
        const note = typeof args.operator_note === "string" ? args.operator_note : undefined;
        await this.patchToExtension(target, note);
        return {
          ok: true,
          data: {
            patchedTo: target,
            characterName: CHARACTERS[target].name,
          },
          stopTurnAfterTool: true,
        };
      }

      case "switch_language": {
        const lang = args.language_code === "fr-FR" ? "fr-FR" : "en-US";
        const reason =
          typeof args.reason === "string" ? args.reason : "Character switched languages mid-call.";
        if (this.activeLanguage !== lang) {
          this.switchActiveLanguage(lang, reason);
        }
        return {
          ok: true,
          data: {
            activeLanguage: lang,
            alreadyActive: this.activeLanguage === lang,
            voice: this.resolveVoiceFor(this.activeExtension, lang),
          },
          sideEffectOnly: true,
        };
      }

      case "check_switchboard_log": {
        const filter = String(args.room_filter ?? "all").trim();
        const entries =
          filter === "all" || !filter
            ? SWITCHBOARD_LOG
            : SWITCHBOARD_LOG.filter(
                (entry) =>
                  entry.fromRoom.includes(filter) || entry.toRoom.includes(filter),
              );

        const newlyUnlocked: string[] = [];
        for (const entry of entries) {
          if (entry.revealsClueId) {
            const res = this.store.unlockClue(
              this.callerKey,
              entry.revealsClueId,
              this.activeExtension,
            );
            if (res.newlyUnlocked && res.clue) {
              newlyUnlocked.push(res.clue.clueId);
              this.emitClueUnlocked(res.clue.clueId);
            }
          }
        }
        this.eventBus.emitCaseState(this.store.getOrCreateCase(this.callerKey, false));
        return {
          ok: true,
          data: {
            entries,
            newlyUnlockedClues: newlyUnlocked,
          },
        };
      }

      case "inspect_crime_scene": {
        const areaKey = String(args.area ?? "") as keyof typeof CRIME_SCENE_AREAS;
        const area = CRIME_SCENE_AREAS[areaKey];
        if (!area) {
          return {
            ok: false,
            data: { error: "Unknown area. Use teacup, safe, service_door, or desk." },
          };
        }
        const unlocked = this.store.unlockClue(
          this.callerKey,
          area.clueId,
          this.activeExtension,
          area.finding,
        );
        if (unlocked.newlyUnlocked) {
          this.emitClueUnlocked(area.clueId);
        }
        this.eventBus.emitCaseState(unlocked.state);
        return {
          ok: true,
          data: {
            area: area.label,
            finding: area.finding,
            clueId: area.clueId,
            newlyUnlocked: unlocked.newlyUnlocked,
          },
        };
      }

      case "record_clue": {
        const clueId = String(args.clue_id ?? "");
        const summary = typeof args.summary === "string" ? args.summary : undefined;
        const res = this.store.unlockClue(
          this.callerKey,
          clueId,
          this.activeExtension,
          summary,
        );
        if (!res.clue) {
          return { ok: false, data: { error: `Unknown clue_id '${clueId}'.` } };
        }
        if (res.newlyUnlocked) {
          this.emitClueUnlocked(clueId);
        }
        this.eventBus.emitCaseState(res.state);
        return {
          ok: true,
          data: { clueId, title: CLUES[clueId].title, newlyUnlocked: res.newlyUnlocked },
          sideEffectOnly: true,
        };
      }

      case "record_contradiction": {
        const rawSuspect = String(args.suspect_extension ?? this.activeExtension);
        const suspectExt: ExtensionId = isValidExtension(rawSuspect)
          ? rawSuspect
          : this.activeExtension;
        const claim = String(args.claim ?? "Contradicted alibi claim.");
        const clueId = String(args.contradicting_clue_id ?? "call_log_409_to_501");

        const res = this.store.recordContradiction(
          this.callerKey,
          suspectExt,
          claim,
          clueId,
        );
        this.eventBus.emitCaseState(res.state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "contradiction_exposed",
          extension: suspectExt,
          characterName: CHARACTERS[suspectExt].name,
          summary: `Lie exposed on Ext ${suspectExt} (${CHARACTERS[suspectExt].name}): ${claim}`,
          meta: {
            suspectExtension: suspectExt,
            contradictingClueId: clueId,
            nervousness: res.state.characterMemory[suspectExt].nervousness,
          },
        });
        return {
          ok: true,
          data: {
            exposed: true,
            newlyExposed: res.newlyExposed,
            nervousness: res.state.characterMemory[suspectExt].nervousness,
          },
          sideEffectOnly: true,
        };
      }

      case "schedule_informant_callback": {
        const delaySec = Math.max(5, Math.min(60, Number(args.delay_seconds ?? 15)));
        const clueHint =
          typeof args.clue_hint === "string"
            ? args.clue_hint
            : "Check Doctor Croft's charcoal overcoat by the north service stairs.";

        const updated = this.store.markOutboundScheduled(this.callerKey);
        this.eventBus.emitCaseState(updated);

        if (this.callerPhoneE164 && this.config.twilioAccountSid && this.config.twilioAuthToken && this.config.twilioPhoneNumber) {
          const check = validateOutboundDestination(this.callerPhoneE164, this.config);
          if (check.valid && check.normalized) {
            const rate = this.store.checkAndRecordOutboundRateLimit(
              check.normalized,
              this.config.maxOutboundPerNumberPerDay,
            );
            if (rate.allowed) {
              const targetNumber = check.normalized;
              const timer = setTimeout(() => {
                void triggerOutboundInformantCall(targetNumber, clueHint, this.config)
                  .then((call) => {
                    this.eventBus.emitTelemetry({
                      callerKey: this.callerKey,
                      kind: "outbound_call",
                      summary: `Anonymous bellhop outbound callback placed (${call.callSid}).`,
                      meta: { callSid: call.callSid, status: call.status },
                    });
                  })
                  .catch((err) => {
                    this.eventBus.emitTelemetry({
                      callerKey: this.callerKey,
                      kind: "error",
                      summary: `Outbound callback failed: ${err instanceof Error ? err.message : String(err)}`,
                    });
                  });
              }, delaySec * 1000);
              this.scheduledCallbacks.push(timer);
              return {
                ok: true,
                data: { scheduled: true, mode: "twilio-pstn", delaySeconds: delaySec },
              };
            }
          }
        }

        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "outbound_call",
          summary: `Informant callback queued (${delaySec}s) — use the Case Board Outbound Trigger to dial any verified +1 phone number.`,
          meta: { simulated: true, delaySeconds: delaySec, clueHint },
        });
        return {
          ok: true,
          data: {
            scheduled: true,
            mode: "simulated",
            delaySeconds: delaySec,
            note: "No live PSTN caller number attached; detective can trigger a live outbound call from the Case Board.",
          },
        };
      }

      case "send_case_dossier_sms": {
        const state = this.store.getOrCreateCase(this.callerKey, false);
        const clueLines =
          state.clues.length > 0
            ? state.clues.map((c) => `• ${CLUES[c.clueId]?.title ?? c.clueId}`).join("\n")
            : "• No clues pinned yet — ask Mabel for the switchboard log!";
        const smsText = `Hotel Bellweather Case Board\n${clueLines}\nRooms: 0 Mabel | 204 Eddie | 312 Clara | 409 Dr. Croft | 501 Sgt. Hale`;

        if (!this.config.enableSmsDossier || !this.callerPhoneE164) {
          return {
            ok: false,
            data: {
              sent: false,
              reason: "SMS dossier is disabled or caller has no PSTN number.",
            },
          };
        }
        try {
          const sent = await sendCaseDossierSms(this.callerPhoneE164, smsText, this.config);
          return { ok: true, data: { sent: true, messageSid: sent.messageSid } };
        } catch (err) {
          return {
            ok: false,
            data: { sent: false, error: err instanceof Error ? err.message : String(err) },
          };
        }
      }

      case "submit_accusation": {
        const rawSuspect = String(args.suspect_ext ?? "");
        const suspectExt: ExtensionId = isValidExtension(rawSuspect) ? rawSuspect : "409";
        const motive = String(args.motive ?? "");
        const keyEvidence = String(args.key_evidence ?? "");
        const state = this.store.getOrCreateCase(this.callerKey, false);
        const verdict = evaluateAccusation(suspectExt, motive, keyEvidence, state);
        const updated = this.store.saveAccusation(this.callerKey, verdict);

        this.eventBus.emitCaseState(updated);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "accusation",
          extension: "501",
          characterName: CHARACTERS["501"].name,
          summary: verdict.solved
            ? `CASE SOLVED! Accused ${CHARACTERS[suspectExt].name} (Score: ${verdict.score}/100).`
            : `Wrong accusation: ${CHARACTERS[suspectExt].name} (Score: ${verdict.score}/100).`,
          meta: {
            solved: verdict.solved,
            score: verdict.score,
            accusedExtension: suspectExt,
          },
        });

        // Deliver Sergeant Hale's verdict immediately without an extra LLM round-trip.
        this.send({
          type: "text",
          token: verdict.verdictNarrative,
          last: true,
          interruptible: true,
        });
        this.inFlightCommitted = true;
        const stateAfterVerdict = this.store.appendTurn(this.callerKey, {
          role: "assistant",
          content: verdict.verdictNarrative,
          extension: "501",
          characterName: CHARACTERS["501"].name,
          timestamp: new Date().toISOString(),
          language: this.activeLanguage,
        });
        this.eventBus.emitCaseState(stateAfterVerdict);

        return {
          ok: true,
          data: {
            solved: verdict.solved,
            score: verdict.score,
            verdictNarrative: verdict.verdictNarrative,
          },
          stopTurnAfterTool: true,
        };
      }

      default:
        return { ok: false, data: { error: `Unknown tool '${toolName}'.` } };
    }
  }

  /**
   * Patches the active phone call seamlessly to another hotel extension WITHOUT
   * dropping the call: plays our synthesized vintage switchboard ring WAV,
   * sends a Twilio Conversation Relay `config` message updating TTS voice,
   * language, and speech hints, and speaks the new character's live greeting.
   */
  private async patchToExtension(
    targetExt: ExtensionId,
    reasonNote?: string,
  ): Promise<void> {
    const prevExt = this.activeExtension;
    const prevState = this.store.getOrCreateCase(this.callerKey, false);
    const alreadyVisited = prevState.characterMemory[targetExt].callsCount > 0;

    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }

    const targetChar = CHARACTERS[targetExt];
    const targetLang = targetChar.ttsLanguage;
    this.activeExtension = targetExt;
    this.activeLanguage = targetLang;
    this.pendingInterruptContext = null;
    this.inFlightAssistantText = "";
    this.inFlightCommitted = true;

    const updatedState = this.store.setExtensionAndLanguage(
      this.callerKey,
      targetExt,
      targetLang,
    );
    this.persistSessionSnapshot();

    // 1. Play vintage switchboard click / ringback effect inline over the call.
    const audioPath = targetExt === "0" ? "/audio/click.wav" : "/audio/patch-ring.wav";
    this.send({
      type: "play",
      source: `${this.config.publicBaseUrl}${audioPath}`,
      loop: 1,
      preemptible: false,
      interruptible: false,
    });

    // 2. Dynamically switch Conversation Relay's voice, language, and hints mid-call.
    this.sendVoiceConfig(targetExt, targetLang);

    // 3. Greet immediately in the new character's distinct voice.
    const greeting =
      alreadyVisited && prevExt !== targetExt
        ? targetChar.returnGreeting
        : targetChar.ringGreeting;

    this.send({
      type: "text",
      token: greeting,
      last: true,
      interruptible: true,
    });

    const stateAfterGreeting = this.store.appendTurn(this.callerKey, {
      role: "assistant",
      content: greeting,
      extension: targetExt,
      characterName: targetChar.name,
      timestamp: new Date().toISOString(),
      language: targetLang,
    });

    this.eventBus.emitCaseState(stateAfterGreeting);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "voice_switch",
      extension: targetExt,
      characterName: targetChar.name,
      summary: `Patched Ext ${prevExt} → Ext ${targetExt} (${targetChar.name}, ${targetLang}, voice ${this.resolveVoiceFor(targetExt, targetLang)}).`,
      meta: {
        fromExtension: prevExt,
        toExtension: targetExt,
        ttsLanguage: targetLang,
        voice: this.resolveVoiceFor(targetExt, targetLang),
        reason: reasonNote,
      },
    });

    if (this.isSimulator) {
      this.armSilenceTimer();
    }
  }

  private switchActiveLanguage(
    languageCode: SupportedLanguageCode,
    reason: string,
  ): void {
    this.activeLanguage = languageCode;
    const state = this.store.setExtensionAndLanguage(
      this.callerKey,
      this.activeExtension,
      languageCode,
    );
    this.persistSessionSnapshot();
    this.sendVoiceConfig(this.activeExtension, languageCode);
    this.eventBus.emitCaseState(state);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "language_switch",
      extension: this.activeExtension,
      characterName: CHARACTERS[this.activeExtension].name,
      summary: `${CHARACTERS[this.activeExtension].name} switched live TTS language to ${languageCode} (${reason}).`,
      meta: {
        ttsLanguage: languageCode,
        voice: this.resolveVoiceFor(this.activeExtension, languageCode),
        reason,
      },
    });
  }

  private resolveVoiceFor(
    extension: ExtensionId,
    languageCode: SupportedLanguageCode,
  ): string {
    if (extension === "312" && languageCode === "fr-FR") {
      return this.config.voices.claraFrench;
    }
    return this.config.voices.byExtension[extension];
  }

  /**
   * Emits a Twilio Conversation Relay `config` WebSocket message updating TTS voice
   * and active `ttsLanguage`, plus a `hints` shorthand message targeting the active
   * transcription stream (including Deepgram `multi`), without dropping the call.
   */
  private sendVoiceConfig(
    extension: ExtensionId,
    languageCode: SupportedLanguageCode,
  ): void {
    const char = CHARACTERS[extension];
    const voice = this.resolveVoiceFor(extension, languageCode);

    const configMsg: ConfigMessage = {
      type: "config",
      language: {
        code: languageCode,
        ttsProvider: this.config.voices.provider,
        voice,
      },
      session: {
        ttsLanguage: languageCode,
      },
    };
    this.send(configMsg);
    this.send({
      type: "hints",
      hints: char.speechHints.join(","),
    });
  }

  /**
   * Safety net for fast voice LLMs: if a character speaks a known secret aloud
   * without also invoking `record_clue`, pin the corresponding clue so the live
   * Case Board stays 100% consistent with what the caller heard.
   */
  private reconcileSpokenClues(extension: ExtensionId, spokenText: string): void {
    const t = spokenText.toLowerCase();
    const toUnlock: string[] = [];

    if (extension === "204") {
      if (/(charcoal\s+overcoat|charcoal\s+coat|service\s+stair)/.test(t)) {
        toUnlock.push("eddie_saw_charcoal_coat");
      }
    } else if (extension === "312") {
      if (/(passkey|passe-partout|clé\s+de\s+service|vanity|coiffeuse)/.test(t)) {
        toUnlock.push("clara_missing_passkey");
      }
      if (
        /(forty\s+thousand|40,000|quarante\s+mille|baccarat|promissory\s+note|reconnaissance\s+de\s+dette|iou)/.test(
          t,
        )
      ) {
        toUnlock.push("clara_french_iou_motive");
      }
    } else if (extension === "501") {
      if (/(chloral\s+hydrate|sedative|bitter\s+almond)/.test(t)) {
        toUnlock.push("forensic_chloral_tea");
      }
      if (/(cufflink|j\.?\s*c\.?)/.test(t)) {
        toUnlock.push("forensic_jc_cufflink");
      }
      if (/(promissory\s+notes|velvet\s+ledger|medical\s+board)/.test(t)) {
        toUnlock.push("forensic_missing_iou");
      }
    }

    for (const clueId of toUnlock) {
      const res = this.store.unlockClue(this.callerKey, clueId, extension);
      if (res.newlyUnlocked) {
        this.emitClueUnlocked(clueId);
      }
    }
  }

  private emitClueUnlocked(clueId: string): void {
    const def = CLUES[clueId];
    if (!def) return;
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "clue_unlocked",
      extension: this.activeExtension,
      characterName: CHARACTERS[this.activeExtension].name,
      summary: `Clue pinned: ${def.title}`,
      meta: { clueId, category: def.category, isKeyEvidence: def.isKeyEvidence },
    });
  }

  private persistSessionSnapshot(): void {
    if (!this.sessionId || !this.callerKey) return;
    this.store.saveSessionSnapshot({
      sessionId: this.sessionId,
      callSid: this.callSid,
      callerKey: this.callerKey,
      activeExtension: this.activeExtension,
      activeLanguage: this.activeLanguage,
      updatedAt: new Date().toISOString(),
    });
  }

  private armSilenceTimer(): void {
    this.clearSilenceTimer();
    if (this.silenceNudgedThisTurn || this.closed || this.silenceTimeoutMs <= 0) return;

    this.silenceTimer = setTimeout(() => {
      if (
        this.closed ||
        this.activeAbortController ||
        this.agentSpeaking ||
        this.clientSpeaking ||
        this.mediaPlaying
      ) {
        return;
      }
      this.silenceNudgedThisTurn = true;
      const char = CHARACTERS[this.activeExtension];
      const nudge =
        this.activeExtension === "0"
          ? "Detective, you still on the wire? Ask for tonight's call log or press two oh four, three twelve, four oh nine, or five oh one."
          : `Hello? Detective, are you still there on line ${this.activeExtension.split("").join(" ")}? Press zero anytime if you want Mabel back at the switchboard.`;
      this.send({ type: "text", token: nudge, last: true, interruptible: true });
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "assistant_turn",
        extension: this.activeExtension,
        characterName: char.name,
        summary: `[Silence watchdog] ${nudge}`,
      });
    }, this.silenceTimeoutMs);
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private armMaxDurationGuard(): void {
    if (this.maxDurationTimer) clearTimeout(this.maxDurationTimer);
    const maxMs = this.config.maxCallDurationSeconds * 1000;
    this.maxDurationTimer = setTimeout(() => {
      if (this.closed) return;
      const signOff =
        "The storm just knocked the trunk line loose, Detective—call right back and Mabel will pick up right where your case board left off!";
      this.send({ type: "text", token: signOff, last: true, interruptible: false });
      this.send({
        type: "end",
        handoffData: JSON.stringify({
          reasonCode: "max-duration-guard",
          farewell: "Line cleared to protect the hotel switchboard. Call back anytime!",
        }),
      });
    }, maxMs);
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearSilenceTimer();
    this.clearDtmfBuffer();
    if (this.maxDurationTimer) {
      clearTimeout(this.maxDurationTimer);
      this.maxDurationTimer = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    // Keep active_sessions snapshot around for Twilio applicationReconnect recovery;
    // only emit call_end telemetry for observability.
    if (this.callerKey) {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId || undefined,
        kind: "call_end",
        extension: this.activeExtension,
        characterName: CHARACTERS[this.activeExtension].name,
        summary: `Call WebSocket closed (Ext ${this.activeExtension}). Case state persisted for future callbacks.`,
      });
    }
  }

  /** Exposed for clean server shutdown during tests. */
  public cancelScheduledCallbacks(): void {
    for (const timer of this.scheduledCallbacks) {
      clearTimeout(timer);
    }
    this.scheduledCallbacks = [];
  }
}
