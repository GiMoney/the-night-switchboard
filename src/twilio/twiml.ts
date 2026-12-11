import twilio from "twilio";
import type { AppConfig } from "../config.js";
import { toWebSocketUrl } from "../config.js";
import { CHARACTERS, isValidExtension } from "../story/caseData.js";
import type { CallerCaseState, EntryMode, ExtensionId } from "../types/game.js";

export interface BuildTwimlOptions {
  config: AppConfig;
  callerKey: string;
  caseState: CallerCaseState;
  entryMode: EntryMode;
  startingExtension?: ExtensionId;
  clueHint?: string;
}

export function buildWelcomeGreeting(options: BuildTwimlOptions): string {
  const { caseState, entryMode, clueHint } = options;
  const ext = options.startingExtension ?? "0";

  if (entryMode === "outbound-tip") {
    const tip =
      clueHint?.trim() ||
      "watch Doctor Croft in room four oh nine and ask Mabel for the eleven forty call log";
    return `Psst... Detective? Night bellhop from Hotel Bellweather here on a spare line. You need to hear this fast: ${tip}. Press zero anytime to flash Mabel at the switchboard, or tell me what room you want next.`;
  }

  if (ext !== "0") {
    return CHARACTERS[ext].ringGreeting;
  }

  if (caseState.callCount > 0 && caseState.accusation?.solved) {
    return `Hotel Bellweather night switchboard, Mabel speaking. Look who called back—the detective who cracked the sapphire locket case with ${caseState.accusation.score} points! Want to replay from scratch or chat with the suspects again?`;
  }

  if (caseState.callCount > 0 && caseState.clues.length > 0) {
    const clueWord = caseState.clues.length === 1 ? "clue" : "clues";
    return `Hotel Bellweather switchboard, Mabel here—welcome back, Detective! You've still got ${caseState.clues.length} ${clueWord} pinned on your case board. Want my call ledger again, or should I plug you into rooms two oh four, three twelve, four oh nine, or five oh one?`;
  }

  return CHARACTERS["0"].ringGreeting;
}

/**
 * Generates exact <Response><Connect><ConversationRelay> TwiML conforming to
 * Twilio's 2026 Conversation Relay reference:
 * https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
 */
export function buildConversationRelayTwiml(options: BuildTwimlOptions): string {
  const { config, callerKey, entryMode, clueHint } = options;
  const startingExtension: ExtensionId =
    options.startingExtension && isValidExtension(options.startingExtension)
      ? options.startingExtension
      : "0";

  const startChar = CHARACTERS[startingExtension];
  const wsUrl = toWebSocketUrl(config.publicBaseUrl, "/ws/conversation-relay");
  const connectActionUrl = `${config.publicBaseUrl}/connect-action`;

  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({ action: connectActionUrl });

  // Twilio's Node SDK passes all attributes directly to xmlbuilder.
  // Cast extends the SDK's slightly older TS definitions with 2026 GA attributes.
  const relayAttrs: Record<string, string | boolean | number> = {
    url: wsUrl,
    welcomeGreeting: buildWelcomeGreeting(options),
    welcomeGreetingInterruptible: "any",
    ttsProvider: config.voices.provider,
    voice: config.voices.byExtension[startingExtension],
    ttsLanguage: startChar.ttsLanguage,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
    transcriptionLanguage: "multi",
    dtmfDetection: true,
    interruptible: "any",
    interruptSensitivity: "medium",
    ignoreBackchannel: true,
    echoPromptFiltering: true,
    turnDetection: true,
    turnMinSilence: 500,
    speechTimeout: "2000",
    applicationReconnect: true,
    events: "config-updated speaker-events",
    hints: startChar.speechHints.join(","),
  };

  if (config.voices.provider === "ElevenLabs") {
    relayAttrs.elevenlabsTextNormalization = "off";
  }

  const relay = connect.conversationRelay(
    relayAttrs as unknown as Parameters<typeof connect.conversationRelay>[0],
  );

  // Pre-declare every language our characters speak so live mid-call `config`
  // voice/language switching never hits Twilio error 64106.
  relay.language({
    code: "en-US",
    ttsProvider: config.voices.provider,
    voice:
      startingExtension === "0" ||
      startingExtension === "204" ||
      startingExtension === "312" ||
      startingExtension === "501"
        ? config.voices.byExtension[startingExtension]
        : config.voices.byExtension["0"],
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });
  relay.language({
    code: "en-GB",
    ttsProvider: config.voices.provider,
    voice: config.voices.byExtension["409"],
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });
  relay.language({
    code: "fr-FR",
    ttsProvider: config.voices.provider,
    voice: config.voices.claraFrench,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });

  // Pass structured metadata to the WebSocket `setup.customParameters` payload.
  relay.parameter({ name: "callerKey", value: callerKey });
  relay.parameter({ name: "entryMode", value: entryMode });
  relay.parameter({ name: "startingExtension", value: startingExtension });
  if (clueHint) {
    relay.parameter({ name: "clueHint", value: clueHint.slice(0, 240) });
  }

  return response.toString();
}

/**
 * Handles the <Connect action="/connect-action"> webhook after Conversation Relay ends
 * (including graceful handoffData inspection).
 */
export function buildConnectActionTwiml(handoffDataRaw?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  let farewell = "Thank you for calling Hotel Bellweather. Good night, Detective.";

  if (handoffDataRaw) {
    try {
      const parsed = JSON.parse(handoffDataRaw) as { reason?: string; farewell?: string };
      if (parsed.farewell) {
        farewell = parsed.farewell;
      }
    } catch {
      // Ignore malformed handoffData and fall back to default farewell.
    }
  }

  response.say({ voice: "Polly.Joanna-Neural" }, farewell);
  response.hangup();
  return response.toString();
}
