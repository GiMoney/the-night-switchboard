import type { MissionStage } from "../types/game.js";
import type { ToolDefinition } from "./types.js";

const TOOL_MAP: Record<string, ToolDefinition> = {
  cut_conduit: {
    name: "cut_conduit",
    description:
      "Cut one of the four colored breaker wires (red, blue, yellow, or green) ONLY after the Operator tells you which color to cut. The server verifies safety and triggers sound effects.",
    inputSchema: {
      type: "object",
      properties: {
        color: {
          type: "string",
          enum: ["red", "blue", "yellow", "green"],
          description: "The wire color instructed by the Operator.",
        },
      },
      required: ["color"],
    },
  },
  submit_door_code: {
    name: "submit_door_code",
    description:
      "Enter a 3-digit blast door override code if the Operator reads it aloud instead of pressing keypad DTMF digits.",
    inputSchema: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "The 3-digit code spoken by the Operator (e.g. '583').",
        },
      },
      required: ["code"],
    },
  },
  reroute_signal: {
    name: "reroute_signal",
    description:
      "Called ONLY when the Operator explicitly commands the relay to jam Director Vance, reroute the line, override containment, or switch back to the survivor.",
    inputSchema: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "Short note of how the Operator triggered the reroute.",
        },
      },
    },
  },
  verify_override_callsign: {
    name: "verify_override_callsign",
    description:
      "Verify the two-word English emergency override callsign spoken by the Operator to release the outer escape hatch.",
    inputSchema: {
      type: "object",
      properties: {
        phrase: {
          type: "string",
          description: "The override callsign or keyword spoken by the Operator.",
        },
      },
      required: ["phrase"],
    },
  },
  end_call: {
    name: "end_call",
    description: "Gracefully close the emergency relay line when the Operator says goodbye.",
    inputSchema: {
      type: "object",
      properties: {
        farewell: {
          type: "string",
          description: "Short farewell spoken before hanging up.",
        },
      },
      required: ["farewell"],
    },
  },
};

/**
 * Scope tools strictly to the active mission stage so the LLM executes fast,
 * stays cheap on token budgets, and never triggers out-of-stage actions.
 */
export function getToolsForStage(stage: MissionStage): ToolDefinition[] {
  switch (stage) {
    case "stage1_breaker":
      return [TOOL_MAP.cut_conduit, TOOL_MAP.end_call];
    case "stage2_door":
      return [TOOL_MAP.submit_door_code, TOOL_MAP.end_call];
    case "stage2_hijack":
      return [TOOL_MAP.reroute_signal, TOOL_MAP.end_call];
    case "stage3_override":
      return [TOOL_MAP.verify_override_callsign, TOOL_MAP.end_call];
    default:
      return [TOOL_MAP.end_call];
  }
}
