/**
 * Twilio Conversation Relay WebSocket protocol message definitions (2026 spec).
 * Ref: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
 * Ref: https://www.twilio.com/docs/voice/conversationrelay/dynamic-configuration
 */

export interface SetupMessage {
  type: "setup";
  sessionId: string;
  accountSid: string;
  parentCallSid?: string;
  callSid: string;
  from: string;
  to: string;
  forwardedFrom?: string;
  callType?: string;
  callerName?: string;
  direction?: string;
  callStatus?: string;
  connectionType?: "initial" | "reconnect";
  reconnectAttempt?: number;
  customParameters?: Record<string, string>;
}

export interface PromptMessage {
  type: "prompt";
  voicePrompt: string;
  lang?: string;
  last?: boolean;
  turnState?: "start" | "interim" | "end";
}

export interface DtmfMessage {
  type: "dtmf";
  digit: string;
}

export interface InterruptMessage {
  type: "interrupt";
  utteranceUntilInterrupt: string;
  durationUntilInterruptMs: number;
}

export interface InfoMessage {
  type: "info";
  name: string;
  /**
   * Twilio sends string values ("on" / "off") for speaker/media events
   * (`agentSpeaking`, `clientSpeaking`, `mediaPlaying`) and objects for `configUpdated`.
   */
  value?: string | Record<string, unknown>;
}

export interface ErrorMessage {
  type: "error";
  description: string;
}

export type InboundRelayMessage =
  | SetupMessage
  | PromptMessage
  | DtmfMessage
  | InterruptMessage
  | InfoMessage
  | ErrorMessage;

export interface TextTokenMessage {
  type: "text";
  token: string;
  last?: boolean;
  lang?: string;
  interruptible?: boolean;
  preemptible?: boolean;
}

export interface PlayMediaMessage {
  type: "play";
  source: string;
  loop?: number;
  preemptible?: boolean;
  interruptible?: boolean;
}

export interface SendDigitsMessage {
  type: "sendDigits";
  digits: string;
}

export interface SwitchLanguageMessage {
  type: "language";
  ttsLanguage?: string;
  transcriptionLanguage?: string;
  hints?: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
}

export interface LanguageConfigEntry {
  code?: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
  hints?: string;
  elevenlabsTextNormalization?: "on" | "auto" | "off";
}

export interface SessionConfigSettings {
  ttsLanguage?: string;
  transcriptionLanguage?: string;
  dtmfDetection?: boolean;
  interruptible?: "none" | "dtmf" | "speech" | "any";
  preemptible?: boolean;
  reportInputDuringAgentSpeech?: "none" | "dtmf" | "speech" | "any";
  partialPrompts?: boolean;
  speechTimeout?: "auto" | number;
  echoPromptFiltering?: boolean;
  interruptSensitivity?: "high" | "medium" | "low";
  ignoreBackchannel?: boolean;
  profanityFilter?: boolean;
  eotThreshold?: number;
  turnDetection?: boolean;
  turnMinSilence?: number;
  includeInPrompt?: "turn-state";
}

export interface ConfigMessage {
  type: "config";
  language?: LanguageConfigEntry | LanguageConfigEntry[];
  session?: SessionConfigSettings;
}

export interface HintsMessage {
  type: "hints";
  hints: string;
}

export interface EndSessionMessage {
  type: "end";
  handoffData?: string;
}

export type OutboundRelayMessage =
  | TextTokenMessage
  | PlayMediaMessage
  | SendDigitsMessage
  | SwitchLanguageMessage
  | ConfigMessage
  | HintsMessage
  | EndSessionMessage;
