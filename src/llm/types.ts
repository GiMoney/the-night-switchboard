import type { ExtensionId, SupportedLanguageCode } from "../types/game.js";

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
   * When true (for example right after patching to a new hotel extension),
   * the session handles speaking the transition/new character greeting directly
   * so the previous character should not speak a redundant follow-up turn.
   */
  stopTurnAfterTool?: boolean;
  /**
   * When true (for pure state-recording tools like record_clue or
   * record_contradiction), if the model already streamed spoken text in the same
   * round, skip the follow-up LLM round-trip to cut latency and avoid double-speaking.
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
  extension: ExtensionId;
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
