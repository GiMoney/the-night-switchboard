import type { WebSocket } from "ws";
import type { SfxName } from "../audio/synthWav.js";
import type { AppConfig } from "../config.js";
import type { DeadSignalEventBus } from "../events/eventBus.js";
import {
  computeEscapeRank,
  extractSpokenThreeDigitCode,
  getRemainingSeconds,
  matchesOverrideCallsign,
  MISTAKE_PENALTY_SEC,
  normalizeWireColor,
  spellDigitsNaturally,
} from "../game/missionEngine.js";
import {
  buildActiveSystemPrompt,
  buildOpeningGreeting,
  getDeliveryTagForState,
} from "../game/prompts.js";
import { isValidScenario, SCENARIOS, VOICE_CAST } from "../game/scenarios.js";
import {
  formatTextForTranscript,
  sanitizeSpokenText,
  StreamingTokenSanitizer,
} from "../llm/tokenSanitizer.js";
import { getToolsForStage } from "../llm/tools.js";
import type { LlmAdapter, LlmMessage, ToolExecutionResult } from "../llm/types.js";
import type { DeadSignalStore } from "../storage/store.js";
import type {
  ActiveMission,
  EntryMode,
  OperatorState,
  ScenarioId,
  SpeakerId,
  SupportedLanguageCode,
  WireColor,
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
import { sendRescueDebriefSms } from "./client.js";

export interface RelaySessionDeps {
  ws: WebSocket;
  config: AppConfig;
  store: DeadSignalStore;
  llm: LlmAdapter;
  eventBus: DeadSignalEventBus;
  isSimulator: boolean;
  silenceTimeoutMs?: number;
}

const DTMF_FLUSH_MS = 1600;
const DEFAULT_SILENCE_TIMEOUT_MS = 24_000;

export class ConversationRelaySession {
  private readonly ws: WebSocket;
  private readonly config: AppConfig;
  private readonly store: DeadSignalStore;
  private readonly llm: LlmAdapter;
  private readonly eventBus: DeadSignalEventBus;
  private readonly isSimulator: boolean;
  private readonly silenceTimeoutMs: number;

  private sessionId = "";
  private callSid = "";
  private callerKey = "";
  private callerPhoneE164: string | null = null;
  private entryMode: EntryMode = "inbound";
  private scenarioId: ScenarioId = "meridian";

  private activeAbortController: AbortController | null = null;
  private activeTurnSeq = 0;
  private inFlightAssistantText = "";
  private inFlightCommitted = false;

  private pendingInterruptContext: {
    utteranceUntilInterrupt: string;
    bargeInSavedJustNow: boolean;
  } | null = null;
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
  private closed = false;
  // Serializes state-mutating async handlers (setup, prompt, dtmf) so concurrent
  // frames never race on SQLite state_json, while interrupt/info apply immediately.
  private messageQueue: Promise<void> = Promise.resolve();

  constructor(deps: RelaySessionDeps) {
    this.ws = deps.ws;
    this.config = deps.config;
    this.store = deps.store;
    this.llm = deps.llm;
    this.eventBus = deps.eventBus;
    this.isSimulator = deps.isSimulator;
    this.silenceTimeoutMs = deps.silenceTimeoutMs ?? DEFAULT_SILENCE_TIMEOUT_MS;

    this.ws.on("message", (raw) => {
      this.onRawMessage(raw.toString());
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

  private enqueue(task: () => Promise<void> | void): void {
    this.messageQueue = this.messageQueue
      .then(async () => {
        if (this.closed) return;
        await task();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey || "unknown",
          sessionId: this.sessionId || undefined,
          kind: "error",
          summary: `Session handler error: ${msg}`,
        });
      });
  }

  private send(message: OutboundRelayMessage): void {
    if (this.closed || this.ws.readyState !== this.ws.OPEN) return;
    this.ws.send(JSON.stringify(message));
  }

  private onRawMessage(raw: string): void {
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
        this.enqueue(() => this.handleSetup(msg));
        break;
      case "prompt":
        if (msg.last !== false && (msg.voicePrompt ?? "").trim()) {
          this.cancelInFlightGeneration();
        }
        this.enqueue(() => this.handlePrompt(msg));
        break;
      case "interrupt":
        this.handleInterrupt(msg);
        break;
      case "dtmf":
        this.enqueue(() => this.handleDtmf(msg));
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

  private getState(): OperatorState {
    return this.store.getOrCreateOperator(this.callerKey, {
      scenarioId: this.scenarioId,
    });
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
        this.scenarioId = snapshot.scenarioId;
        const state = this.getState();
        this.sendVoiceConfig(snapshot.activeSpeaker, snapshot.activeLanguage);
        this.eventBus.emitOperatorState(state);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "call_reconnect",
          speakerId: snapshot.activeSpeaker,
          speakerName: VOICE_CAST[snapshot.activeSpeaker].name,
          stage: state.activeMission.stage,
          summary: `Reconnected WebSocket (attempt #${msg.reconnectAttempt ?? 1}) and restored ${VOICE_CAST[snapshot.activeSpeaker].name}.`,
          meta: { reconnectAttempt: msg.reconnectAttempt ?? 1 },
        });
        this.armMaxDurationGuard();
        return;
      }
    }

    this.callerKey =
      custom.callerKey?.trim() ||
      (msg.from && msg.from.trim()) ||
      `operator_${this.sessionId.slice(-8)}`;
    this.callerPhoneE164 = /^\+\d{10,15}$/.test(msg.from || "")
      ? msg.from
      : /^\+\d{10,15}$/.test(this.callerKey)
        ? this.callerKey
        : null;

    const rawMode = custom.entryMode;
    this.entryMode =
      rawMode === "webrtc" || rawMode === "outbound-callback" || rawMode === "simulator"
        ? rawMode
        : this.isSimulator
          ? "simulator"
          : "inbound";

    const reqScenario = custom.scenarioId?.trim().toLowerCase() ?? "";
    this.scenarioId = isValidScenario(reqScenario) ? reqScenario : "meridian";

    // Look up operator: if TwiML already generated a fresh missionId matching activeMission,
    // reuse it so the greeting spoken by Twilio matches the exact puzzle on screen!
    let state = this.store.getOperator(this.callerKey);
    const requestedMissionId = custom.missionId?.trim();
    if (
      state &&
      requestedMissionId &&
      state.activeMission.missionId === requestedMissionId
    ) {
      state.callCount += 1;
      state.activeMission.startedAtMs = Date.now();
      this.store.saveOperator(state);
    } else if (
      this.isSimulator &&
      state &&
      state.activeMission.scenarioId === this.scenarioId &&
      state.activeMission.stage === "stage1_breaker" &&
      state.transcript.length === 0
    ) {
      state.callCount += 1;
      state.activeMission.startedAtMs = Date.now();
      this.store.saveOperator(state);
    } else {
      state = this.store.startFreshMission(this.callerKey, this.scenarioId, {
        incrementCallCount: true,
      });
    }

    const mission = state.activeMission;
    const openingGreeting = buildOpeningGreeting(
      state,
      mission,
      this.entryMode === "outbound-callback",
    );

    // Record clean readable subtitles in transcript while Twilio speaks per-sentence tags.
    if (state.transcript.length === 0) {
      state = this.store.appendTurn(this.callerKey, {
        role: "assistant",
        content: formatTextForTranscript(openingGreeting),
        speakerId: mission.activeSpeaker,
        speakerName: VOICE_CAST[mission.activeSpeaker].name,
        stage: mission.stage,
        timestamp: new Date().toISOString(),
        language: mission.activeLanguage,
      });
    }

    this.persistSessionSnapshot(state.activeMission);
    this.eventBus.emitOperatorState(state);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "call_start",
      speakerId: mission.activeSpeaker,
      speakerName: VOICE_CAST[mission.activeSpeaker].name,
      stage: mission.stage,
      summary: `Emergency signal connected (${this.entryMode}) — ${SCENARIOS[mission.scenarioId].title} [Seed ${mission.seedCode}]`,
      meta: {
        entryMode: this.entryMode,
        scenarioId: mission.scenarioId,
        seedCode: mission.seedCode,
        voiceId: this.config.voices.bySpeaker[mission.activeSpeaker],
      },
    });

    // In Simulator mode there is no TwiML welcomeGreeting, so send the opening line over WS.
    if (this.isSimulator) {
      this.send({ type: "text", token: openingGreeting, last: true });
    }

    this.armMaxDurationGuard();
    this.resetSilenceTimer();
  }

  private async handlePrompt(msg: PromptMessage): Promise<void> {
    if (msg.last === false) return;
    const spoken = (msg.voicePrompt ?? "").trim();
    if (!spoken) return;

    const now = Date.now();
    const wordCount = spoken.split(/\s+/).filter(Boolean).length;
    if (
      now - this.lastPromptAt < 1200 &&
      wordCount <= 2 &&
      this.lastPromptText.toLowerCase().includes(spoken.toLowerCase())
    ) {
      return;
    }
    this.lastPromptText = spoken;
    this.lastPromptAt = now;

    this.clearSilenceTimer();
    this.silenceNudgedThisTurn = false;
    this.cancelInFlightGeneration();

    let state = this.getState();
    let mission = state.activeMission;

    // Check timer expiration first.
    if (this.checkAndHandleTimeout(state)) {
      return;
    }

    const activeSpeaker = mission.activeSpeaker;
    const activeLang = mission.activeLanguage;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "prompt",
      speakerId: activeSpeaker,
      speakerName: VOICE_CAST[activeSpeaker].name,
      stage: mission.stage,
      summary: `Operator: "${spoken}"`,
      meta: { lang: msg.lang ?? activeLang },
    });

    state = this.store.appendTurn(this.callerKey, {
      role: "user",
      content: spoken,
      speakerId: activeSpeaker,
      speakerName: VOICE_CAST[activeSpeaker].name,
      stage: mission.stage,
      timestamp: new Date().toISOString(),
      language: msg.lang ?? activeLang,
    });
    this.eventBus.emitOperatorState(state);

    // --- Fast deterministic Stage 3 English override callsign check ---
    if (mission.stage === "stage3_override") {
      if (matchesOverrideCallsign(spoken, mission.stage3)) {
        await this.completeStage3Escape("voice_callsign", spoken);
        return;
      }
    }

    // --- Fast deterministic Stage 2.5 vocal jam/reroute check ---
    if (
      mission.stage === "stage2_hijack" &&
      /\b(jam|reroute|override|switch back|cut him off|disconnect vance|star)\b/i.test(
        spoken,
      )
    ) {
      await this.triggerHijackJam("voice_command");
      return;
    }

    // --- Fast deterministic Stage 1 unambiguous wire cut check (zero hesitation!) ---
    if (mission.stage === "stage1_breaker") {
      const unambiguousColor = this.detectUnambiguousWireCommand(spoken);
      if (unambiguousColor) {
        const res = await this.executeCutConduit(unambiguousColor);
        if (res.stopTurnAfterTool) {
          return;
        }
      }
    }

    // --- Fast deterministic Stage 2 spoken 3-digit code check ---
    if (mission.stage === "stage2_door") {
      const spokenCode = extractSpokenThreeDigitCode(spoken);
      if (spokenCode && spokenCode !== mission.stage2.stampedDigits) {
        const res = await this.executeDoorCodeAttempt(spokenCode, "voice");
        if (res.stopTurnAfterTool) {
          return;
        }
      }
    }

    // Otherwise run the live streaming LLM with stage-scoped tools.
    state = this.getState();
    mission = state.activeMission;
    await this.streamLlmReply(state, mission);
  }

  /**
   * Detects clear wire-cut commands while safely ignoring negative warnings like
   * "don't cut red!" or "not red, wait!" so barge-in stops never trigger the wrong wire!
   */
  private detectUnambiguousWireCommand(spoken: string): WireColor | null {
    const lower = spoken.toLowerCase();
    const colorMatches = [
      ...(lower.match(/\b(blue|cobalt)\b/g) ? (["blue"] as WireColor[]) : []),
      ...(lower.match(/\b(yellow|amber|orange|gold)\b/g) ? (["yellow"] as WireColor[]) : []),
      ...(lower.match(/\b(green|emerald)\b/g) ? (["green"] as WireColor[]) : []),
      ...(lower.match(/\b(red|crimson)\b/g) ? (["red"] as WireColor[]) : []),
    ];

    if (colorMatches.length === 1) {
      const color = colorMatches[0];
      if (/\b(don't|dont|do not|never|not|stop|wait|no)\b/.test(lower)) {
        return null;
      }
      if (
        /\b(cut|snip|pull|yank|grab|do|try|go|choose|pick|it's|its)\b/.test(lower) ||
        lower.split(/\s+/).length <= 3
      ) {
        return color;
      }
    }

    // Handle classic barge-in correction: "don't cut red, cut blue!"
    const positiveAfter = lower.match(
      /\b(?:cut|snip|pull|grab|do|try|take|use)\s+(?:the\s+)?(blue|cobalt|yellow|amber|green|emerald|red)\b/g,
    );
    if (positiveAfter && positiveAfter.length > 0) {
      const lastAction = positiveAfter[positiveAfter.length - 1];
      const idx = lower.lastIndexOf(lastAction);
      const preceding = lower.slice(Math.max(0, idx - 12), idx);
      if (!/\b(don't|dont|not|never)\s*$/.test(preceding)) {
        return normalizeWireColor(lastAction);
      }
    }

    return null;
  }

  private async streamLlmReply(
    state: OperatorState,
    mission: ActiveMission,
  ): Promise<void> {
    const turnSeq = ++this.activeTurnSeq;
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    this.inFlightAssistantText = "";
    this.inFlightCommitted = false;

    const interruptCtx = this.pendingInterruptContext;
    this.pendingInterruptContext = null;

    const systemPrompt = buildActiveSystemPrompt(state, mission, {
      wasJustInterrupted: Boolean(interruptCtx),
      interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
      bargeInSavedJustNow: Boolean(interruptCtx?.bargeInSavedJustNow),
    });

    const historyMessages = this.buildHistoryMessages(state, mission);
    // Scope tools safely to what the caller actually said so an LLM can NEVER
    // hallucinate cutting a wire or submitting a door code during a "Wait, repeat that!" barge-in.
    const latestUserTurn = [...state.transcript].reverse().find((t) => t.role === "user");
    const lastSpoken = latestUserTurn?.content ?? "";
    const tools = getToolsForStage(mission.stage).filter((tool) => {
      if (tool.name === "cut_conduit") {
        const lower = lastSpoken.toLowerCase();
        const colorsMentioned = [
          /\b(blue|cobalt)\b/.test(lower),
          /\b(yellow|amber|orange|gold)\b/.test(lower),
          /\b(green|emerald)\b/.test(lower),
          /\b(red|crimson)\b/.test(lower),
        ].filter(Boolean).length;
        if (colorsMentioned === 0) return false;
        if (
          colorsMentioned === 1 &&
          /\b(don't|dont|do not|never|not|stop|wait|no)\b/.test(lower)
        ) {
          return false;
        }
        return true;
      }
      if (tool.name === "submit_door_code") {
        return Boolean(extractSpokenThreeDigitCode(lastSpoken));
      }
      if (tool.name === "end_call") {
        return /\b(goodbye|bye|hang up|end call|disconnect)\b/i.test(lastSpoken);
      }
      return true;
    });
    const speakerId = mission.activeSpeaker;
    const speakerName = VOICE_CAST[speakerId].name;
    const deliveryTag = getDeliveryTagForState(speakerId, mission);
    const sanitizer = new StreamingTokenSanitizer({ defaultDeliveryTag: deliveryTag });

    try {
      const result = await this.llm.streamReply({
        systemPrompt,
        messages: historyMessages,
        tools,
        speakerId,
        stage: mission.stage,
        activeLanguage: mission.activeLanguage,
        wasJustInterrupted: Boolean(interruptCtx),
        interruptedUtterance: interruptCtx?.utteranceUntilInterrupt,
        signal: abortController.signal,
        onToken: (rawToken) => {
          if (abortController.signal.aborted || turnSeq !== this.activeTurnSeq) return;
          const clean = sanitizer.push(rawToken);
          if (!clean) return;
          this.inFlightAssistantText += clean;
          this.send({ type: "text", token: clean, last: false });
        },
        executeTool: (name, args) => this.executeTool(name, args),
      });

      if (turnSeq !== this.activeTurnSeq) return;

      const tail = sanitizer.flush();
      if (tail && !result.aborted && !result.stoppedByTool) {
        this.inFlightAssistantText += tail;
        this.send({ type: "text", token: tail, last: false });
      }

      if (result.aborted) return;

      let spokenText = this.inFlightAssistantText.trim();
      if (!result.stoppedByTool && !spokenText) {
        // Safety net if a reasoning model hits a stop token before emitting speech.
        spokenText = sanitizeSpokenText(
          this.buildContextualFallbackLine(mission),
          deliveryTag,
        );
        this.inFlightAssistantText = spokenText;
        this.send({ type: "text", token: spokenText, last: true });
      } else if (!result.stoppedByTool) {
        this.send({ type: "text", token: "", last: true });
      }

      const displayText = formatTextForTranscript(spokenText);
      if (displayText && !this.inFlightCommitted) {
        this.inFlightCommitted = true;
        const latest = this.store.appendTurn(this.callerKey, {
          role: "assistant",
          content: displayText,
          speakerId,
          speakerName,
          stage: this.getState().activeMission.stage,
          timestamp: new Date().toISOString(),
          language: this.getState().activeMission.activeLanguage,
        });
        this.eventBus.emitOperatorState(latest);
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "assistant_turn",
          speakerId,
          speakerName,
          stage: latest.activeMission.stage,
          summary: `${speakerName}: "${displayText.slice(0, 120)}${displayText.length > 120 ? "…" : ""}"`,
          latencyMs: result.firstTokenLatencyMs ?? undefined,
          meta: { tools: result.toolCallsExecuted, deliveryTag },
        });
      }

      if (!this.closed) {
        this.resetSilenceTimer();
      }
    } catch (err) {
      if (abortController.signal.aborted) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "error",
        speakerId,
        speakerName,
        summary: `LLM error (${this.llm.providerName}): ${errMsg}`,
      });
      const recovery = sanitizeSpokenText(
        mission.activeSpeaker === "iris"
          ? "Signal interference detected. Repeat your two-word authorization callsign, or dial star nine pound."
          : "[panting] Static just cut you out—say that again fast!",
        deliveryTag,
      );
      this.send({ type: "text", token: recovery, last: true });
      this.resetSilenceTimer();
    }
  }

  private buildContextualFallbackLine(mission: ActiveMission): string {
    if (mission.stage === "stage1_breaker") {
      return `[gasp] Hands off! Gauge reads ${mission.stage1.voltage.replace("V", "")} volts, ${mission.stage1.pattern.toLowerCase()}—red, blue, yellow, or green, which wire do I cut?`;
    }
    if (mission.stage === "stage2_door") {
      return `I'm at the keypad—Sector ${mission.stage2.sector}, digits ${spellDigitsNaturally(mission.stage2.stampedDigits)}. Punch the transformed code plus pound!`;
    }
    if (mission.stage === "stage2_hijack") {
      return `[chuckles] Still trying to fight the containment lock, Operator?`;
    }
    if (mission.stage === "stage3_override") {
      return `IRIS Security Core standing by. Read your two-word override callsign aloud, or dial star nine pound.`;
    }
    return `[panting] Copy that, Operator—stay on the line with me!`;
  }

  private buildHistoryMessages(state: OperatorState, mission: ActiveMission): LlmMessage[] {
    return state.transcript.slice(-14).map((t) => ({
      role: t.role,
      content:
        t.role === "assistant" && t.speakerId !== mission.activeSpeaker
          ? `[Earlier — ${t.speakerName}]: ${t.content}`
          : t.content,
    }));
  }

  private handleInterrupt(msg: InterruptMessage): void {
    const partial = (msg.utteranceUntilInterrupt ?? "").trim();
    const durationMs = Number(msg.durationUntilInterruptMs ?? 0);

    // Filter out Twilio false-positive echo micro-interrupts.
    if (durationMs > 0 && durationMs < 250 && partial.length === 0) {
      return;
    }

    this.cancelInFlightGeneration();

    const state = this.getState();
    const mission = state.activeMission;
    const speakerId = mission.activeSpeaker;
    const speakerName = VOICE_CAST[speakerId].name;

    if (partial) {
      this.store.replaceLastAssistantTurnOnInterrupt(this.callerKey, speakerId, partial);
    }

    let bargeInSavedJustNow = false;
    // Flagship game moment: interrupting the survivor during Stage 1 before they touch
    // the wrong wire awards a genuine Barge-In Save bonus!
    if (mission.stage === "stage1_breaker" && !mission.stage1.bargeInSaved) {
      mission.stage1.bargeInSaved = true;
      mission.bargeInSaves += 1;
      bargeInSavedJustNow = true;
      this.store.saveOperator(state);
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "barge_in_save",
        speakerId,
        speakerName,
        stage: mission.stage,
        summary: `BARGE-IN SAVE! Operator cut off ${speakerName} before touching the ${mission.stage1.temptedWrongWire.toUpperCase()} wire!`,
        meta: { durationMs, partial },
      });
    } else {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "interrupt",
        speakerId,
        speakerName,
        stage: mission.stage,
        summary: `Caller barged in on ${speakerName} after ${durationMs}ms${partial ? ` ("${partial.slice(0, 60)}")` : ""}`,
        meta: { durationMs, partial },
      });
    }

    this.pendingInterruptContext = {
      utteranceUntilInterrupt: partial,
      bargeInSavedJustNow,
    };
    this.eventBus.emitOperatorState(this.getState());
  }

  private async handleDtmf(msg: DtmfMessage): Promise<void> {
    const digit = (msg.digit ?? "").trim();
    if (!digit) return;

    this.clearSilenceTimer();
    const state = this.getState();
    const mission = state.activeMission;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "dtmf",
      speakerId: mission.activeSpeaker,
      speakerName: VOICE_CAST[mission.activeSpeaker].name,
      stage: mission.stage,
      summary: `Keypad DTMF tone: ${digit}`,
      meta: { digit },
    });

    if (this.checkAndHandleTimeout(state)) return;

    // Instant Stage 2.5 countermeasure: pressing '*' jams Director Vance immediately!
    if (mission.stage === "stage2_hijack" && digit === "*") {
      this.dtmfBuffer = "";
      if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
      await this.triggerHijackJam("dtmf_star");
      return;
    }

    // Accumulate digits for Stage 2 blast door code (e.g. 583#) or Stage 3 backup (*9#)
    if (digit === "#") {
      if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      await this.processDtmfCode(code);
      return;
    }

    this.dtmfBuffer += digit;

    // Immediate Stage 2 flush when 3 digits are entered and stage is blast door?
    // Wait briefly (1.6s) in case user presses '#' right after the 3rd digit;
    // flush immediately if buffer reaches 4+ digits.
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
    if (this.dtmfBuffer.length >= 4) {
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      await this.processDtmfCode(code);
      return;
    }

    this.dtmfTimer = setTimeout(() => {
      const code = this.dtmfBuffer;
      this.dtmfBuffer = "";
      this.enqueue(() => this.processDtmfCode(code));
    }, DTMF_FLUSH_MS);
  }

  private async processDtmfCode(rawCode: string): Promise<void> {
    const cleaned = rawCode.trim();
    if (!cleaned) return;

    const state = this.getState();
    const mission = state.activeMission;

    if (mission.stage === "stage2_hijack" && cleaned.includes("*")) {
      await this.triggerHijackJam("dtmf_star");
      return;
    }

    if (mission.stage === "stage3_override") {
      if (cleaned === "*9" || cleaned === "9" || cleaned === "*9#") {
        await this.completeStage3Escape("dtmf_backup", "*9#");
        return;
      }
      this.playSfx("spark-error");
      this.speakDirect(
        "iris",
        "Keypad code invalid. Speak the glowing two-word override callsign on your terminal, or dial star nine pound.",
        "en-US",
      );
      return;
    }

    if (mission.stage === "stage2_door") {
      const digitsOnly = cleaned.replace(/\D/g, "").slice(-3);
      if (digitsOnly.length === 3) {
        await this.executeDoorCodeAttempt(digitsOnly, "dtmf");
        return;
      }
      this.speakDirect(
        mission.activeSpeaker,
        `I only caught ${digitsOnly.length} digits—punch all three cipher digits plus pound!`,
        "en-US",
      );
      return;
    }

    // If caller dials during Stage 1, gently nudge them to speak the wire color.
    if (mission.stage === "stage1_breaker") {
      this.speakDirect(
        mission.activeSpeaker,
        "Keypad's dead until aux power is back—tell me which wire to cut: red, blue, yellow, or green!",
        "en-US",
      );
    }
  }

  private async executeTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ToolExecutionResult> {
    const state = this.getState();
    const mission = state.activeMission;

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "tool_call",
      speakerId: mission.activeSpeaker,
      speakerName: VOICE_CAST[mission.activeSpeaker].name,
      stage: mission.stage,
      summary: `Tool executed: ${toolName}(${JSON.stringify(args)})`,
      meta: { toolName, args },
    });

    switch (toolName) {
      case "cut_conduit": {
        const color = normalizeWireColor(String(args.color ?? ""));
        if (!color) {
          return { ok: false, data: { error: "Need red, blue, yellow, or green." } };
        }
        return this.executeCutConduit(color);
      }

      case "submit_door_code": {
        const digits = String(args.code ?? "").replace(/\D/g, "").slice(0, 3);
        if (digits.length !== 3) {
          return { ok: false, data: { error: "Need a 3-digit door code." } };
        }
        return this.executeDoorCodeAttempt(digits, "voice");
      }

      case "reroute_signal": {
        await this.triggerHijackJam("voice_tool");
        return {
          ok: true,
          stopTurnAfterTool: true,
          data: { status: "rerouted_to_iris_override" },
        };
      }

      case "verify_override_callsign": {
        const phrase = String(args.phrase ?? "").trim();
        if (matchesOverrideCallsign(phrase, mission.stage3)) {
          await this.completeStage3Escape("voice_tool", phrase);
          return {
            ok: true,
            stopTurnAfterTool: true,
            data: { status: "hatch_released", escaped: true },
          };
        }
        return this.recordStage3Mistake(phrase);
      }

      case "end_call": {
        const farewell =
          String(args.farewell ?? "").trim() ||
          "Copy that, Operator. Closing the emergency channel.";
        if (this.sessionId) {
          this.store.deleteSessionSnapshot(this.sessionId);
        }
        this.send({
          type: "end",
          handoffData: JSON.stringify({
            reason: "operator_hangup",
            farewell,
            stage: mission.stage,
          }),
        });
        return {
          ok: true,
          stopTurnAfterTool: true,
          data: { status: "ending_call" },
        };
      }

      default:
        return { ok: false, data: { error: `Unknown tool: ${toolName}` } };
    }
  }

  private async executeCutConduit(color: WireColor): Promise<ToolExecutionResult> {
    const state = this.getState();
    const mission = state.activeMission;
    if (mission.stage !== "stage1_breaker") {
      return { ok: true, data: { alreadyCleared: true } };
    }

    mission.stage1.attempts += 1;

    if (color === mission.stage1.correctWire) {
      mission.stage1.solved = true;
      mission.stage = "stage2_door";
      mission.panic = Math.max(28, mission.panic - 22);
      this.store.saveOperator(state);
      this.persistSessionSnapshot(mission);

      this.playSfx("power-up");

      const survivorId = SCENARIOS[mission.scenarioId].survivorId;
      const stampedSpoken = spellDigitsNaturally(mission.stage2.stampedDigits);
      const line = `[sighs] [excited] YES! Cutting ${color} killed the surge—aux power's back! I'm at the blast door keypad now. The metal plate says Sector ${mission.stage2.sector}, digits ${stampedSpoken}. Punch the cipher code plus pound on your keypad!`;

      this.speakDirect(survivorId, line, "en-US");

      this.eventBus.emitOperatorState(this.getState());
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "stage_cleared",
        speakerId: survivorId,
        speakerName: VOICE_CAST[survivorId].name,
        stage: "stage2_door",
        summary: `STAGE 1 CLEARED! Cut ${color.toUpperCase()} wire. Blast door plate: Sector ${mission.stage2.sector} / ${mission.stage2.stampedDigits}.`,
        meta: {
          color,
          sector: mission.stage2.sector,
          stampedDigits: mission.stage2.stampedDigits,
        },
      });

      this.resetSilenceTimer();
      return {
        ok: true,
        stopTurnAfterTool: true,
        data: { cleared: true, nextStage: "stage2_door" },
      };
    }

    // Wrong wire!
    mission.mistakes += 1;
    mission.penaltySec += MISTAKE_PENALTY_SEC;
    mission.panic = Math.min(100, mission.panic + 20);
    this.store.saveOperator(state);
    this.playSfx("spark-error");

    if (this.checkAndHandleTimeout(state)) {
      return { ok: false, stopTurnAfterTool: true, data: { timedOut: true } };
    }

    this.eventBus.emitOperatorState(this.getState());
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "error",
      speakerId: mission.activeSpeaker,
      speakerName: VOICE_CAST[mission.activeSpeaker].name,
      stage: mission.stage,
      summary: `WRONG WIRE (${color.toUpperCase()})! -${MISTAKE_PENALTY_SEC}s clock penalty.`,
      meta: { color, penaltySec: MISTAKE_PENALTY_SEC },
    });

    const survivorId = SCENARIOS[mission.scenarioId].survivorId;
    const voltageSpoken = `${mission.stage1.voltage.replace("V", "")} volts ${mission.stage1.pattern.toLowerCase()}`;
    this.speakDirect(
      survivorId,
      `[gasp] Ow—WRONG WIRE! ${color} just arced and shaved thirty seconds off our clock! The gauge says ${voltageSpoken}—check your breaker table and give me the right color!`,
      "en-US",
    );
    this.resetSilenceTimer();

    return {
      ok: false,
      stopTurnAfterTool: true,
      data: {
        cleared: false,
        wrongColor: color,
        penaltySec: MISTAKE_PENALTY_SEC,
        remainingSec: getRemainingSeconds(mission),
      },
    };
  }

  private async executeDoorCodeAttempt(
    code: string,
    via: "dtmf" | "voice",
  ): Promise<ToolExecutionResult> {
    const state = this.getState();
    const mission = state.activeMission;
    if (mission.stage !== "stage2_door") {
      return { ok: true, data: { alreadyCleared: true } };
    }

    mission.stage2.attempts += 1;

    if (code === mission.stage2.expectedCode) {
      mission.stage2.solved = true;
      mission.stage = "stage2_hijack";
      mission.activeSpeaker = "vance";
      mission.activeLanguage = "en-GB";
      mission.panic = Math.min(95, mission.panic + 18);
      this.store.saveOperator(state);
      this.persistSessionSnapshot(mission);

      // 1. Heavy metallic blast door unlock SFX
      this.playSfx("blast-door");
      // 2. Sudden static crackle + ominous tritone hijack SFX
      this.playSfx("hijack-static");
      // 3. LIVE MID-CALL TWILIO VOICE + LANGUAGE SWITCH -> Director Alistair Vance (en-GB)
      this.sendVoiceConfig("vance", "en-GB");

      const scenario = SCENARIOS[mission.scenarioId];
      const vanceLine = `[slow, low voice] Impressive, Operator. You actually unlocked ${scenario.code}'s blast door. Pity I'm sealing the outer airlock on ${scenario.survivorName} right now—and hijacking your relay line to watch.`;
      this.speakDirect("vance", vanceLine, "en-GB");

      this.eventBus.emitOperatorState(this.getState());
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "stage_cleared",
        speakerId: scenario.survivorId,
        speakerName: scenario.survivorName,
        stage: "stage2_hijack",
        summary: `STAGE 2 CLEARED via ${via.toUpperCase()} (${code}#)! Blast door unsealed.`,
        meta: { code, via },
      });
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId,
        kind: "hijack",
        speakerId: "vance",
        speakerName: VOICE_CAST.vance.name,
        stage: "stage2_hijack",
        summary: `SIGNAL HIJACKED! Live voice swap to Director Alistair Vance (en-GB). Press * to jam carrier.`,
        meta: { voiceId: this.config.voices.bySpeaker.vance, language: "en-GB" },
      });

      this.resetSilenceTimer();
      return {
        ok: true,
        stopTurnAfterTool: true,
        data: { cleared: true, hijackedBy: "vance" },
      };
    }

    // Wrong door code!
    mission.mistakes += 1;
    mission.penaltySec += MISTAKE_PENALTY_SEC;
    mission.panic = Math.min(100, mission.panic + 16);
    this.store.saveOperator(state);
    this.playSfx("spark-error");

    if (this.checkAndHandleTimeout(state)) {
      return { ok: false, stopTurnAfterTool: true, data: { timedOut: true } };
    }

    const survivorId = SCENARIOS[mission.scenarioId].survivorId;
    const stampedSpoken = spellDigitsNaturally(mission.stage2.stampedDigits);
    this.speakDirect(
      survivorId,
      `[gasp] Red light—${code} was rejected and cost us thirty seconds! The plate reads Sector ${mission.stage2.sector}, digits ${stampedSpoken}. Recheck the cipher and try again!`,
      "en-US",
    );

    this.eventBus.emitOperatorState(this.getState());
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "error",
      speakerId: survivorId,
      speakerName: VOICE_CAST[survivorId].name,
      stage: "stage2_door",
      summary: `WRONG BLAST DOOR CODE (${code}) via ${via}! -${MISTAKE_PENALTY_SEC}s penalty.`,
      meta: { code, via },
    });
    this.resetSilenceTimer();

    return {
      ok: false,
      stopTurnAfterTool: true,
      data: { cleared: false, attemptedCode: code },
    };
  }

  private async triggerHijackJam(via: string): Promise<void> {
    const state = this.getState();
    const mission = state.activeMission;
    if (mission.stage !== "stage2_hijack") return;

    this.cancelInFlightGeneration();
    mission.stage3.hijackJammed = true;
    mission.stage = "stage3_override";
    mission.activeSpeaker = "iris";
    mission.activeLanguage = "en-US";
    this.store.saveOperator(state);
    this.persistSessionSnapshot(mission);

    // 1. Radio frequency jump static SFX
    this.playSfx("hijack-static");
    // 2. LIVE MID-CALL VOICE SWITCH -> IRIS Facility Security Core (en-US)
    this.sendVoiceConfig("iris", "en-US");

    const irisLine = `Carrier jammed. Director Vance locked out. IRIS Security Core online—state the glowing two-word override callsign on your terminal, or dial star nine pound.`;
    this.speakDirect("iris", irisLine, "en-US");

    this.eventBus.emitOperatorState(this.getState());
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "voice_switch",
      speakerId: "iris",
      speakerName: VOICE_CAST.iris.name,
      stage: "stage3_override",
      summary: `Vance jammed (${via})! Live voice swap to IRIS · Facility Security Core (en-US).`,
      meta: {
        via,
        language: "en-US",
        voiceId: this.config.voices.bySpeaker.iris,
      },
    });
    this.resetSilenceTimer();
  }

  private async recordStage3Mistake(phrase: string): Promise<ToolExecutionResult> {
    const state = this.getState();
    const mission = state.activeMission;
    mission.stage3.attempts += 1;
    mission.mistakes += 1;
    mission.penaltySec += 15;
    this.store.saveOperator(state);
    this.playSfx("spark-error");

    if (this.checkAndHandleTimeout(state)) {
      return { ok: false, stopTurnAfterTool: true, data: { timedOut: true } };
    }

    this.speakDirect(
      "iris",
      `Callsign rejected. Read the glowing two-word override callsign shown on your terminal—or dial star nine pound.`,
      "en-US",
    );
    this.eventBus.emitOperatorState(this.getState());
    this.resetSilenceTimer();
    return {
      ok: false,
      stopTurnAfterTool: true,
      data: { matched: false, attemptedPhrase: phrase },
    };
  }

  private async completeStage3Escape(via: string, input: string): Promise<void> {
    const state = this.getState();
    const mission = state.activeMission;
    if (mission.stage !== "stage3_override") return;

    this.cancelInFlightGeneration();

    const nowMs = Date.now();
    const remainingSec = getRemainingSeconds(mission, nowMs);
    const rank = computeEscapeRank(remainingSec, mission.mistakes, mission.bargeInSaves);
    const survivorId = SCENARIOS[mission.scenarioId].survivorId;

    mission.stage3.solved = true;
    mission.stage = "escaped";
    mission.endedAtMs = nowMs;
    mission.remainingSecAtEnd = remainingSec;
    mission.rank = rank;
    mission.panic = 8;
    mission.activeSpeaker = survivorId;
    mission.activeLanguage = "en-US";
    this.store.saveOperator(state);
    this.persistSessionSnapshot(mission);

    // 1. IRIS confirms voiceprint override
    this.speakDirect(
      "iris",
      "Voiceprint verified. Outer escape hatch releasing.",
      "en-US",
      "calm, slowly",
    );
    // 2. Decompression whoosh + triumphant major chord SFX
    this.playSfx("airlock-open");
    // 3. LIVE MID-CALL VOICE SWITCH BACK TO SURVIVOR (en-US)
    this.sendVoiceConfig(survivorId, "en-US");

    const bargeNote =
      mission.bargeInSaves > 0
        ? "And seriously—cutting me off before I grabbed that wire saved my life. "
        : "";
    const victoryLine = `[laughs] [panting] Fresh air! I'm out—oh my god, I'm actually outside! ${bargeNote}You pulled me out with ${remainingSec} seconds left—Rank ${rank}, Operator. I owe you everything!`;
    this.speakDirect(survivorId, victoryLine, "en-US");

    const updated = this.store.recordCompletedMission(
      this.callerKey,
      mission,
      true,
      rank,
      remainingSec,
    );
    const leaderboard = this.store.getLeaderboard();

    this.eventBus.emitOperatorState(updated);
    this.eventBus.emitLeaderboard(leaderboard);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "mission_escaped",
      speakerId: survivorId,
      speakerName: VOICE_CAST[survivorId].name,
      stage: "escaped",
      summary: `SURVIVOR ESCAPED (${via}: ${input})! Rank ${rank} · ${remainingSec}s remaining · ${mission.bargeInSaves} barge-in save(s).`,
      meta: { via, input, rank, remainingSec, bargeInSaves: mission.bargeInSaves },
    });

    if (this.config.enableSmsDebrief && this.callerPhoneE164) {
      void sendRescueDebriefSms(
        this.callerPhoneE164,
        `DEAD SIGNAL DEBRIEF — ${SCENARIOS[mission.scenarioId].survivorName} ESCAPED! Rank ${rank} | ${remainingSec}s left | Seed ${mission.seedCode}. Call back anytime to run the next sector.`,
        this.config,
      ).catch((err) => {
        this.eventBus.emitTelemetry({
          callerKey: this.callerKey,
          sessionId: this.sessionId,
          kind: "error",
          summary: `SMS debrief delivery failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    }

    this.resetSilenceTimer();
  }

  private checkAndHandleTimeout(state: OperatorState): boolean {
    const mission = state.activeMission;
    if (mission.stage === "escaped" || mission.stage === "failed") return false;

    const remaining = getRemainingSeconds(mission);
    if (remaining > 0) return false;

    mission.stage = "failed";
    mission.endedAtMs = Date.now();
    mission.remainingSecAtEnd = 0;
    mission.rank = "F";
    mission.panic = 100;
    const survivorId = SCENARIOS[mission.scenarioId].survivorId;
    mission.activeSpeaker = survivorId;
    mission.activeLanguage = "en-US";
    this.store.saveOperator(state);

    this.playSfx("spark-error");
    this.sendVoiceConfig(survivorId, "en-US");
    this.speakDirect(
      survivorId,
      "[panting] [gasp] Zero on the clock—the bulkhead just sealed completely! Signal's breaking up... Operator, reset the relay and try again!",
      "en-US",
    );

    const updated = this.store.recordCompletedMission(
      this.callerKey,
      mission,
      false,
      "F",
      0,
    );
    this.eventBus.emitOperatorState(updated);
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "mission_failed",
      speakerId: survivorId,
      speakerName: VOICE_CAST[survivorId].name,
      stage: "failed",
      summary: `SIGNAL LOST — Countdown reached 00:00 on ${SCENARIOS[mission.scenarioId].title}.`,
    });
    return true;
  }

  private speakDirect(
    speakerId: SpeakerId,
    text: string,
    language: SupportedLanguageCode,
    overrideDeliveryTag?: string,
  ): void {
    const mission = this.getState().activeMission;
    const deliveryTag = overrideDeliveryTag ?? getDeliveryTagForState(speakerId, mission);
    const ttsText = sanitizeSpokenText(text, deliveryTag);
    const displayText = formatTextForTranscript(ttsText);
    this.send({ type: "text", token: ttsText, last: true });
    const latest = this.store.appendTurn(this.callerKey, {
      role: "assistant",
      content: displayText,
      speakerId,
      speakerName: VOICE_CAST[speakerId].name,
      stage: mission.stage,
      timestamp: new Date().toISOString(),
      language,
    });
    this.eventBus.emitOperatorState(latest);
  }

  private playSfx(name: SfxName): void {
    const source = `${this.config.publicBaseUrl}/audio/${name}.wav`;
    this.send({
      type: "play",
      source,
      loop: 1,
      interruptible: false,
      preemptible: false,
    });
    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "sfx_play",
      summary: `SFX played: /audio/${name}.wav`,
      meta: { sfx: name, source },
    });
  }

  private sendVoiceConfig(
    speakerId: SpeakerId,
    language: SupportedLanguageCode,
  ): void {
    const voice = this.config.voices.bySpeaker[speakerId];
    // Twilio's WebSocket `config` message validates `language` strictly — do NOT
    // pass TwiML-only `elevenlabsTextNormalization` here (causes atomic Error 64107).
    const configMsg: ConfigMessage = {
      type: "config",
      language: {
        code: language,
        ttsProvider: this.config.voices.provider,
        voice,
      },
      session: {
        ttsLanguage: language,
        transcriptionLanguage: "en-US",
      },
    };
    this.send(configMsg);

    const hints = VOICE_CAST[speakerId].speechHints.join(",");
    if (hints) {
      this.send({ type: "hints", hints });
    }

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey,
      sessionId: this.sessionId,
      kind: "voice_switch",
      speakerId,
      speakerName: VOICE_CAST[speakerId].name,
      summary: `Twilio config -> ${VOICE_CAST[speakerId].name} (${language}, ${voice})`,
      meta: { voice, language },
    });
  }

  private handleInfo(msg: InfoMessage): void {
    const rawName = (msg.name ?? "").trim();
    const rawValue =
      typeof msg.value === "string" ? msg.value.trim().toLowerCase() : "";

    if (rawName === "agentSpeaking") {
      this.agentSpeaking = rawValue === "on";
      if (this.agentSpeaking) {
        this.clearSilenceTimer();
      } else {
        this.resetSilenceTimer();
      }
    } else if (rawName === "clientSpeaking") {
      this.clientSpeaking = rawValue === "on";
      if (this.clientSpeaking) {
        this.clearSilenceTimer();
      } else {
        this.resetSilenceTimer();
      }
    } else if (rawName === "mediaPlaying") {
      this.mediaPlaying = rawValue === "on";
      if (this.mediaPlaying) {
        this.clearSilenceTimer();
      } else {
        this.resetSilenceTimer();
      }
    }

    this.eventBus.emitTelemetry({
      callerKey: this.callerKey || "unknown",
      sessionId: this.sessionId || undefined,
      kind: "twilio_info",
      summary: rawName
        ? `Twilio info: ${rawName}=${rawValue || "ok"}`
        : "Twilio info event",
      meta: { name: rawName, value: rawValue, raw: msg },
    });
  }

  private persistSessionSnapshot(mission: ActiveMission): void {
    if (!this.sessionId) return;
    this.store.saveSessionSnapshot({
      sessionId: this.sessionId,
      callSid: this.callSid,
      callerKey: this.callerKey,
      activeSpeaker: mission.activeSpeaker,
      activeLanguage: mission.activeLanguage,
      scenarioId: mission.scenarioId,
      updatedAt: new Date().toISOString(),
    });
  }

  private cancelInFlightGeneration(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    this.activeTurnSeq += 1;
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private resetSilenceTimer(): void {
    this.clearSilenceTimer();
    if (
      this.closed ||
      this.silenceNudgedThisTurn ||
      this.agentSpeaking ||
      this.clientSpeaking ||
      this.mediaPlaying
    ) {
      return;
    }
    const state = this.getState();
    const mission = state.activeMission;
    if (mission.stage === "escaped" || mission.stage === "failed") return;

    this.silenceTimer = setTimeout(() => {
      if (
        this.closed ||
        this.agentSpeaking ||
        this.clientSpeaking ||
        this.mediaPlaying
      ) {
        return;
      }
      const latest = this.getState();
      if (this.checkAndHandleTimeout(latest)) return;
      const m = latest.activeMission;
      if (m.stage === "escaped" || m.stage === "failed") return;

      this.silenceNudgedThisTurn = true;
      let nudge = "";
      if (m.stage === "stage1_breaker") {
        nudge = `[panting] Operator, you still there?! Meter's ${m.stage1.voltage} ${m.stage1.pattern.toLowerCase()}—which wire do I cut?`;
      } else if (m.stage === "stage2_door") {
        nudge = `Hello?! Sector ${m.stage2.sector}, digits ${spellDigitsNaturally(m.stage2.stampedDigits)}—punch the cipher code plus pound!`;
      } else if (m.stage === "stage2_hijack") {
        nudge = `[chuckles] Speechless, Operator? That countdown won't wait forever.`;
      } else if (m.stage === "stage3_override") {
        nudge = `IRIS Security Core awaiting authorization. Speak your two-word override callsign, or dial star nine pound.`;
      }
      if (nudge) {
        this.speakDirect(m.activeSpeaker, nudge, m.activeLanguage);
      }
    }, this.silenceTimeoutMs);
  }

  private armMaxDurationGuard(): void {
    if (this.maxDurationTimer) clearTimeout(this.maxDurationTimer);
    this.maxDurationTimer = setTimeout(() => {
      if (this.closed) return;
      if (this.sessionId) {
        this.store.deleteSessionSnapshot(this.sessionId);
      }
      this.send({
        type: "end",
        handoffData: JSON.stringify({
          reason: "max_duration_reached",
          farewell: "Emergency relay link timed out. Call back anytime to open a fresh signal.",
        }),
      });
    }, this.config.maxCallDurationSeconds * 1000);
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelInFlightGeneration();
    this.clearSilenceTimer();
    if (this.dtmfTimer) clearTimeout(this.dtmfTimer);
    if (this.maxDurationTimer) clearTimeout(this.maxDurationTimer);
    if (this.callerKey) {
      this.eventBus.emitTelemetry({
        callerKey: this.callerKey,
        sessionId: this.sessionId || undefined,
        kind: "call_end",
        summary: "Emergency relay WebSocket closed.",
      });
    }
  }
}
