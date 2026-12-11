import type { ExtensionId } from "../types/game.js";
import type { ToolDefinition } from "./types.js";

export const SWITCHBOARD_TOOLS: ToolDefinition[] = [
  {
    name: "patch_extension",
    description:
      "Patch the live phone call to another hotel room extension without hanging up, switching Conversation Relay's voice and character live. Use 0 for Mabel (Operator), 204 for Eddie Vance, 312 for Clara Moreau, 409 for Dr. Julian Croft, and 501 for Sergeant Roy Hale.",
    inputSchema: {
      type: "object",
      properties: {
        extension: {
          type: "string",
          enum: ["0", "204", "312", "409", "501"],
          description: "Target hotel room extension number.",
        },
        operator_note: {
          type: "string",
          description: "Brief context note passed across the switchboard.",
        },
      },
      required: ["extension"],
    },
  },
  {
    name: "switch_language",
    description:
      "Switch the live Conversation Relay TTS and STT language mid-call for bilingual character Clara Moreau (Room 312).",
    inputSchema: {
      type: "object",
      properties: {
        language_code: {
          type: "string",
          enum: ["en-US", "fr-FR"],
          description: "Target BCP-47 language code.",
        },
        reason: {
          type: "string",
          description: "Why the character switched languages.",
        },
      },
      required: ["language_code"],
    },
  },
  {
    name: "check_switchboard_log",
    description:
      "Query Hotel Bellweather's 1947 switchboard call log (Mabel on Ext 0) to reveal exact room-to-room call times tonight and pin call-log clues to the Detective's Case Board.",
    inputSchema: {
      type: "object",
      properties: {
        room_filter: {
          type: "string",
          description:
            "Optional room number to filter by (e.g. '409', '204', '312', '501'), or 'all' for the full log.",
        },
      },
    },
  },
  {
    name: "inspect_crime_scene",
    description:
      "Have Sergeant Roy Hale (Penthouse 501) physically examine an area of the Penthouse 501 crime scene and pin forensic evidence to the Case Board.",
    inputSchema: {
      type: "object",
      properties: {
        area: {
          type: "string",
          enum: ["teacup", "safe", "service_door", "desk"],
          description: "Specific crime-scene area inside Penthouse 501 to inspect.",
        },
      },
      required: ["area"],
    },
  },
  {
    name: "record_clue",
    description:
      "Pin a newly uncovered clue onto the Detective's live Case Board when a character reveals a key piece of testimony or motive.",
    inputSchema: {
      type: "object",
      properties: {
        clue_id: {
          type: "string",
          enum: [
            "call_log_409_to_501",
            "call_log_204_key",
            "eddie_saw_charcoal_coat",
            "clara_missing_passkey",
            "clara_french_iou_motive",
            "forensic_chloral_tea",
            "forensic_jc_cufflink",
            "forensic_missing_iou",
          ],
          description: "Canonical identifier of the clue being uncovered.",
        },
        summary: {
          type: "string",
          description: "Short one-sentence summary of what the detective learned.",
        },
      },
      required: ["clue_id"],
    },
  },
  {
    name: "record_contradiction",
    description:
      "Log a caught lie or alibi contradiction when the detective confronts a suspect with hard evidence, spiking their nervousness meter on the live Case Board.",
    inputSchema: {
      type: "object",
      properties: {
        suspect_extension: {
          type: "string",
          enum: ["204", "312", "409"],
          description: "Room extension of the suspect whose lie was exposed.",
        },
        claim: {
          type: "string",
          description: "The false alibi claim the suspect had made.",
        },
        contradicting_clue_id: {
          type: "string",
          description: "The clue_id that disproves the suspect's claim.",
        },
      },
      required: ["suspect_extension", "claim", "contradicting_clue_id"],
    },
  },
  {
    name: "schedule_informant_callback",
    description:
      "Schedule an outbound Twilio callback from an anonymous hotel bellhop who rings the detective's phone with a whispered lead.",
    inputSchema: {
      type: "object",
      properties: {
        delay_seconds: {
          type: "number",
          description: "Seconds to wait before placing the callback (5 to 60).",
        },
        clue_hint: {
          type: "string",
          description: "Short hint the anonymous informant will whisper.",
        },
      },
    },
  },
  {
    name: "send_case_dossier_sms",
    description:
      "Send a concise SMS recap of the detective's currently unlocked clues and hotel room extensions via Twilio Messaging (if enabled).",
    inputSchema: {
      type: "object",
      properties: {
        note: {
          type: "string",
          description: "Short closing note from Mabel for the SMS.",
        },
      },
    },
  },
  {
    name: "submit_accusation",
    description:
      "Formally arrest and accuse a suspect inside Penthouse 501 (Sergeant Roy Hale). Evaluates the detective's deduction against ground truth and closes the case.",
    inputSchema: {
      type: "object",
      properties: {
        suspect_ext: {
          type: "string",
          enum: ["204", "312", "409"],
          description: "Room extension of the suspect being accused.",
        },
        motive: {
          type: "string",
          description: "The detective's stated motive for the suspect.",
        },
        key_evidence: {
          type: "string",
          description: "The key evidence the detective cited.",
        },
      },
      required: ["suspect_ext"],
    },
  },
];

const TOOLS_BY_EXTENSION: Record<ExtensionId, readonly string[]> = {
  "0": [
    "check_switchboard_log",
    "patch_extension",
    "schedule_informant_callback",
    "send_case_dossier_sms",
  ],
  "204": ["record_contradiction", "record_clue", "patch_extension"],
  "312": ["switch_language", "record_clue", "patch_extension"],
  "409": ["record_contradiction", "patch_extension"],
  "501": ["inspect_crime_scene", "submit_accusation", "patch_extension"],
};

/**
 * Returns only the tools valid for the active hotel room extension.
 * Keeps LLM prompt token count low for real-time voice latency and prevents
 * redundant tool calls (e.g. Mabel calling record_clue after check_switchboard_log).
 */
export function getToolsForExtension(
  extension: ExtensionId,
  activeLanguage?: string,
): ToolDefinition[] {
  const allowed = new Set(TOOLS_BY_EXTENSION[extension]);
  return SWITCHBOARD_TOOLS.filter((tool) => {
    if (!allowed.has(tool.name)) return false;
    // Avoid burning a tool round if Clara is already in fr-FR unless caller wants to switch back.
    if (tool.name === "switch_language" && extension !== "312") return false;
    void activeLanguage;
    return true;
  });
}
