export type ExtensionId = "0" | "204" | "312" | "409" | "501";

export type TtsProviderName = "ElevenLabs" | "Google";

export type SupportedLanguageCode = "en-US" | "en-GB" | "en-AU" | "fr-FR";

export type EntryMode = "inbound" | "webrtc" | "outbound-tip" | "simulator";

export interface CharacterProfile {
  extension: ExtensionId;
  name: string;
  role: string;
  roomLabel: string;
  tagline: string;
  ttsLanguage: SupportedLanguageCode;
  secondaryLanguage?: SupportedLanguageCode;
  speechHints: string[];
  /** Default opening line when patched through to this extension. */
  ringGreeting: string;
  /** Shorter line if the detective calls this same room back later. */
  returnGreeting: string;
  /** Persona instructions injected into the LLM system prompt. */
  personaPrompt: string;
  /** Facts this character knows and can divulge under questioning. */
  secretsPrompt: string;
  /** Known false claim (for suspects) that can be contradicted. */
  alibiClaim?: string;
}

export interface ClueDefinition {
  id: string;
  title: string;
  shortDetail: string;
  sourceExtension: ExtensionId;
  category: "log" | "witness" | "forensic" | "motive";
  isKeyEvidence: boolean;
}

export interface SwitchboardLogEntry {
  time: string;
  fromRoom: string;
  toRoom: string;
  duration: string;
  note: string;
  revealsClueId?: string;
}

export interface CrimeSceneArea {
  area: "teacup" | "safe" | "service_door" | "desk";
  label: string;
  finding: string;
  clueId: string;
}

export interface DiscoveredClue {
  clueId: string;
  discoveredAt: string;
  discoveredVia: ExtensionId;
  note: string;
}

export interface ExposedContradiction {
  id: string;
  suspectExtension: ExtensionId;
  claim: string;
  contradictingClueId: string;
  exposedAt: string;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
  extension: ExtensionId;
  characterName: string;
  timestamp: string;
  interrupted?: boolean;
  language?: string;
}

export interface CharacterMemory {
  extension: ExtensionId;
  callsCount: number;
  nervousness: number; // 0..100
  trust: number; // 0..100
  interruptedCount: number;
  lastSpokenAt: string | null;
}

export interface AccusationResult {
  accusedExtension: ExtensionId;
  solved: boolean;
  score: number;
  motiveSummary: string;
  verdictNarrative: string;
  submittedAt: string;
}

export interface CallerCaseState {
  callerKey: string;
  displayLabel: string;
  callCount: number;
  activeExtension: ExtensionId;
  activeLanguage: SupportedLanguageCode;
  clues: DiscoveredClue[];
  contradictions: ExposedContradiction[];
  characterMemory: Record<ExtensionId, CharacterMemory>;
  transcript: ConversationTurn[];
  accusation: AccusationResult | null;
  outboundCallbackScheduled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LiveTelemetryEvent {
  id: string;
  timestamp: string;
  callerKey: string;
  sessionId?: string;
  kind:
    | "call_start"
    | "call_reconnect"
    | "call_end"
    | "prompt"
    | "assistant_turn"
    | "interrupt"
    | "dtmf"
    | "voice_switch"
    | "language_switch"
    | "tool_call"
    | "clue_unlocked"
    | "contradiction_exposed"
    | "accusation"
    | "outbound_call"
    | "twilio_info"
    | "error";
  extension?: ExtensionId;
  characterName?: string;
  summary: string;
  latencyMs?: number;
  meta?: Record<string, unknown>;
}
