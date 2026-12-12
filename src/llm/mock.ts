import {
  extractSpokenThreeDigitCode,
  normalizeWireColor,
} from "../game/missionEngine.js";
import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

/**
 * Deterministic, zero-key mock LLM adapter used for offline automated tests and
 * instant fallback when no cloud LLM API key is configured.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly providerName = "mock" as const;
  readonly modelName = "dead-signal-deterministic-v1";

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    const lastUser = [...request.messages].reverse().find((m) => m.role === "user");
    const text = (lastUser?.content ?? "").trim();
    const lower = text.toLowerCase();
    const toolCallsExecuted: string[] = [];

    const streamOut = async (reply: string): Promise<StreamReplyResponse> => {
      const tokens = reply.split(/(\s+)/).filter(Boolean);
      let fullText = "";
      let firstTokenLatencyMs: number | null = null;
      for (const tok of tokens) {
        if (request.signal.aborted) {
          return {
            fullText: fullText.trim(),
            aborted: true,
            stoppedByTool: false,
            toolCallsExecuted,
            firstTokenLatencyMs,
          };
        }
        if (firstTokenLatencyMs === null) {
          firstTokenLatencyMs = Date.now() - startTs;
        }
        fullText += tok;
        request.onToken(tok);
      }
      return {
        fullText: fullText.trim(),
        aborted: false,
        stoppedByTool: false,
        toolCallsExecuted,
        firstTokenLatencyMs,
      };
    };

    if (/\b(goodbye|hang up|bye)\b/.test(lower)) {
      toolCallsExecuted.push("end_call");
      await request.executeTool("end_call", {
        farewell: "Copy that, Operator. Closing the relay line.",
      });
      return {
        fullText: "",
        aborted: false,
        stoppedByTool: true,
        toolCallsExecuted,
        firstTokenLatencyMs: Date.now() - startTs,
      };
    }

    if (request.stage === "stage1_breaker") {
      const color = normalizeWireColor(text);
      if (color) {
        toolCallsExecuted.push("cut_conduit");
        const res = await request.executeTool("cut_conduit", { color });
        if (res.stopTurnAfterTool) {
          return {
            fullText: "",
            aborted: false,
            stoppedByTool: true,
            toolCallsExecuted,
            firstTokenLatencyMs: Date.now() - startTs,
          };
        }
        if (!res.ok) {
          return streamOut(
            `[gasp] Wrong wire! Sparks just flew everywhere and took thirty seconds off the clock! Read your schematic again—which color?`,
          );
        }
      }
      if (request.wasJustInterrupted) {
        return streamOut(
          "[gasp] Whoa—hand off! You scared the life out of me! Okay, I'm not touching it—tell me which color wire to cut: red, blue, yellow, or green?",
        );
      }
      return streamOut(
        "[panting] Check your breaker table! I'm staring at the red, blue, yellow, and green wires right now—tell me which color to cut!",
      );
    }

    if (request.stage === "stage2_door") {
      const code = extractSpokenThreeDigitCode(text);
      if (code) {
        toolCallsExecuted.push("submit_door_code");
        const res = await request.executeTool("submit_door_code", { code });
        if (res.stopTurnAfterTool) {
          return {
            fullText: "",
            aborted: false,
            stoppedByTool: true,
            toolCallsExecuted,
            firstTokenLatencyMs: Date.now() - startTs,
          };
        }
        if (!res.ok) {
          return streamOut(
            "[gasp] Red light—locked out! Double check the sector cipher on your manual and punch the three digits plus pound!",
          );
        }
      }
      return streamOut(
        "I'm right at the blast door keypad! Check your sector cipher rules and punch the transformed three-digit code plus pound!",
      );
    }

    if (request.stage === "stage2_hijack") {
      if (/\b(jam|reroute|override|switch|maya|devon|hale|cut off|star)\b/.test(lower)) {
        toolCallsExecuted.push("reroute_signal");
        const res = await request.executeTool("reroute_signal", { reason: text });
        if (res.stopTurnAfterTool) {
          return {
            fullText: "",
            aborted: false,
            stoppedByTool: true,
            toolCallsExecuted,
            firstTokenLatencyMs: Date.now() - startTs,
          };
        }
      }
      return streamOut(
        "[chuckles] How heroic, Operator. Unless you know how to jam my containment carrier with your keypad, this lockdown stays sealed.",
      );
    }

    if (request.stage === "stage3_override") {
      toolCallsExecuted.push("verify_override_callsign");
      const res = await request.executeTool("verify_override_callsign", { phrase: text });
      if (res.stopTurnAfterTool) {
        return {
          fullText: "",
          aborted: false,
          stoppedByTool: true,
          toolCallsExecuted,
          firstTokenLatencyMs: Date.now() - startTs,
        };
      }
      return streamOut(
        "Authorization callsign not recognized. Read the glowing two-word override callsign on your terminal, or dial star nine pound.",
      );
    }

    if (request.stage === "escaped") {
      return streamOut(
        "[laughs] [sighs] Still catching my breath out here! You pulled off a miracle, Operator—call back anytime for the next sector.",
      );
    }

    return streamOut(
      "[sighs] The bulkhead sealed shut and the carrier wave is dying. Reset the terminal to open a fresh signal.",
    );
  }
}
