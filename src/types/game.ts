export type ScenarioId = "meridian" | "metro" | "beacon";

export type SpeakerId = "maya" | "devon" | "hale" | "vance" | "iris";

export type WireColor = "red" | "blue" | "yellow" | "green";

export type CipherSector = "A" | "B" | "C";

export type MissionStage =
  | "stage1_breaker"
  | "stage2_door"
  | "stage2_hijack"
  | "stage3_override"
  | "escaped"
  | "failed";

export type TtsProviderName = "ElevenLabs" | "Google";

export type SupportedLanguageCode = "en-US" | "en-GB";

export type EntryMode = "inbound" | "webrtc" | "outbound-callback" | "simulator";

export interface VoiceCastProfile {
  speakerId: SpeakerId;
  name: string;
  role: string;
  actorLabel: string;
  vibe: string;
  ttsLanguage: SupportedLanguageCode;
  previewUrl: string;
  speechHints: string[];
}

export interface ScenarioDefinition {
  id: ScenarioId;
  code: string;
  title: string;
  location: string;
  hazard: string;
  survivorId: "maya" | "devon" | "hale";
  survivorName: string;
  survivorRole: string;
  shortPitch: string;
  stage1Context: string;
  stage2Context: string;
  stage3Context: string;
  personaPrompt: string;
}

export interface Stage1BreakerPuzzle {
  voltage: "120V" | "240V" | "480V";
  pattern: "SPARKING" | "PULSING" | "STEADY";
  wiresPresent: WireColor[];
  temptedWrongWire: WireColor;
  correctWire: WireColor;
  solved: boolean;
  attempts: number;
  bargeInSaved: boolean;
}

export interface Stage2DoorPuzzle {
  stampedDigits: string; // e.g. "472"
  sector: CipherSector;
  expectedCode: string; // 3-digit transformed answer, e.g. "583"
  solved: boolean;
  attempts: number;
}

export interface Stage3OverridePuzzle {
  callsign: string; // e.g. "OVERRIDE PHOENIX"
  keyword: string; // e.g. "PHOENIX"
  clearanceCode: string; // e.g. "ALPHA-7"
  acceptedVariants: string[];
  backupDtmf: string; // "*9#"
  hijackJammed: boolean;
  solved: boolean;
  attempts: number;
}

export interface ActiveMission {
  missionId: string;
  seedCode: string;
  scenarioId: ScenarioId;
  stage: MissionStage;
  activeSpeaker: SpeakerId;
  activeLanguage: SupportedLanguageCode;
  startedAtMs: number;
  endedAtMs: number | null;
  timeBudgetSec: number;
  penaltySec: number;
  panic: number; // 0..100
  mistakes: number;
  bargeInSaves: number;
  stage1: Stage1BreakerPuzzle;
  stage2: Stage2DoorPuzzle;
  stage3: Stage3OverridePuzzle;
  rank: "S" | "A" | "B" | "F" | null;
  remainingSecAtEnd: number | null;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
  speakerId: SpeakerId;
  speakerName: string;
  stage: MissionStage;
  timestamp: string;
  interrupted?: boolean;
  language?: string;
}

export interface CompletedMissionRecord {
  missionId: string;
  seedCode: string;
  scenarioId: ScenarioId;
  scenarioTitle: string;
  survivorName: string;
  escaped: boolean;
  rank: "S" | "A" | "B" | "F";
  remainingSec: number;
  bargeInSaves: number;
  mistakes: number;
  completedAt: string;
}

export interface OperatorState {
  callerKey: string;
  displayLabel: string;
  callCount: number;
  rescuesCompleted: number;
  currentStreak: number;
  bestRemainingSec: number;
  activeMission: ActiveMission;
  transcript: ConversationTurn[];
  history: CompletedMissionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface LeaderboardEntry {
  displayLabel: string;
  scenarioId: ScenarioId;
  scenarioTitle: string;
  survivorName: string;
  rank: "S" | "A" | "B";
  remainingSec: number;
  bargeInSaves: number;
  completedAt: string;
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
    | "barge_in_save"
    | "dtmf"
    | "voice_switch"
    | "language_switch"
    | "sfx_play"
    | "tool_call"
    | "stage_cleared"
    | "hijack"
    | "mission_escaped"
    | "mission_failed"
    | "outbound_call"
    | "twilio_info"
    | "error";
  speakerId?: SpeakerId;
  speakerName?: string;
  stage?: MissionStage;
  summary: string;
  latencyMs?: number;
  meta?: Record<string, unknown>;
}
