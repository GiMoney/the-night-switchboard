import type { MissionStage, SpeakerId, SupportedLanguageCode } from "../types/game.js";

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<
      string,
      {
        type: string;
        description: string;
        enum?: string[];
      }
    >;
    required?: string[];
  };
}

export interface ToolExecutionResult {
  ok: boolean;
  data: Record<string, unknown>;
  /**
   * When true (for example right after an SFX + live voice swap transition),
   * the session speaks the scripted/actor handoff directly so the previous
   * speaker does not emit a redundant follow-up turn.
   */
  stopTurnAfterTool?: boolean;
  /**
   * When true, if the model already streamed spoken text alongside this tool,
   * finish the turn immediately without an extra LLM round-trip.
   */
  sideEffectOnly?: boolean;
}

export type ToolExecutor = (
  toolName: string,
  args: Record<string, unknown>,
) => Promise<ToolExecutionResult>;

export interface StreamReplyRequest {
  systemPrompt: string;
  messages: LlmMessage[];
  tools: ToolDefinition[];
  speakerId: SpeakerId;
  stage: MissionStage;
  activeLanguage: SupportedLanguageCode;
  wasJustInterrupted?: boolean;
  interruptedUtterance?: string;
  signal: AbortSignal;
  onToken: (token: string) => void;
  executeTool: ToolExecutor;
}

export interface StreamReplyResponse {
  fullText: string;
  aborted: boolean;
  stoppedByTool: boolean;
  toolCallsExecuted: string[];
  firstTokenLatencyMs: number | null;
}

export interface LlmAdapter {
  readonly providerName: "anthropic" | "openai" | "groq" | "gemini" | "mock";
  readonly modelName: string;
  streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse>;
}
