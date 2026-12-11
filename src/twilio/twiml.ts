import twilio from "twilio";
import type { AppConfig } from "../config.js";
import { toWebSocketUrl } from "../config.js";
import { buildOpeningGreeting } from "../game/prompts.js";
import { isValidScenario, SCENARIOS, VOICE_CAST } from "../game/scenarios.js";
import type {
  ActiveMission,
  EntryMode,
  OperatorState,
  ScenarioId,
} from "../types/game.js";

export interface BuildTwimlOptions {
  config: AppConfig;
  callerKey: string;
  operator: OperatorState;
  mission: ActiveMission;
  entryMode: EntryMode;
}

/**
 * Generates <Response><Connect><ConversationRelay> TwiML with Twilio's 2026 GA
 * attributes and all 3 voice-actor languages (en-US, en-GB, fr-FR) pre-declared
 * so mid-call voice/language swaps work seamlessly with zero Error 64106.
 */
export function buildConversationRelayTwiml(options: BuildTwimlOptions): string {
  const { config, callerKey, operator, mission, entryMode } = options;
  const scenario = SCENARIOS[mission.scenarioId];
  const survivor = VOICE_CAST[scenario.survivorId];
  const wsUrl = toWebSocketUrl(config.publicBaseUrl, "/ws/conversation-relay");
  const connectActionUrl = `${config.publicBaseUrl}/connect-action`;

  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect({ action: connectActionUrl });

  const openingGreeting = buildOpeningGreeting(
    operator,
    mission,
    entryMode === "outbound-callback",
  );

  const relayAttrs: Record<string, string | boolean | number> = {
    url: wsUrl,
    welcomeGreeting: openingGreeting,
    welcomeGreetingInterruptible: "any",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpeaker[scenario.survivorId],
    ttsLanguage: "en-US",
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
    transcriptionLanguage: "multi",
    dtmfDetection: true,
    interruptible: "any",
    interruptSensitivity: "medium",
    ignoreBackchannel: true,
    echoPromptFiltering: true,
    turnDetection: true,
    turnMinSilence: 480,
    speechTimeout: "1800",
    applicationReconnect: true,
    events: "config-updated speaker-events",
    hints: survivor.speechHints.join(","),
  };

  if (config.voices.provider === "ElevenLabs") {
    relayAttrs.elevenlabsTextNormalization = "off";
  }

  const relay = connect.conversationRelay(
    relayAttrs as unknown as Parameters<typeof connect.conversationRelay>[0],
  );

  // Pre-declare all 3 mission languages so mid-call switches to Director Vance (en-GB)
  // and Colette's French Schneider Airlock (fr-FR) never trigger Twilio error 64106.
  relay.language({
    code: "en-US",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpeaker[scenario.survivorId],
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });
  relay.language({
    code: "en-GB",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpeaker.vance,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });
  relay.language({
    code: "fr-FR",
    ttsProvider: config.voices.provider,
    voice: config.voices.bySpeaker.colette,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
  });

  relay.parameter({ name: "callerKey", value: callerKey });
  relay.parameter({ name: "entryMode", value: entryMode });
  relay.parameter({ name: "scenarioId", value: mission.scenarioId });
  relay.parameter({ name: "missionId", value: mission.missionId });

  return response.toString();
}

export function resolveRequestedScenario(raw?: string): ScenarioId {
  const cleaned = (raw ?? "").trim().toLowerCase();
  return isValidScenario(cleaned) ? cleaned : "meridian";
}

export function buildConnectActionTwiml(handoffDataRaw?: string): string {
  const response = new twilio.twiml.VoiceResponse();
  let farewell = "Emergency relay channel closed. Stay safe, Operator.";

  if (handoffDataRaw) {
    try {
      const parsed = JSON.parse(handoffDataRaw) as { farewell?: string };
      if (parsed.farewell) {
        farewell = parsed.farewell;
      }
    } catch {
      // Fall back to default farewell.
    }
  }

  response.say({ voice: "Polly.Joanna-Neural" }, farewell);
  response.hangup();
  return response.toString();
}
