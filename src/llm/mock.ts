import type { ExtensionId } from "../types/game.js";
import type { LlmAdapter, StreamReplyRequest, StreamReplyResponse } from "./types.js";

function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function detectExtensionRequest(text: string): ExtensionId | null {
  const lower = text.toLowerCase();
  const wantsTransfer =
    /\b(connect me|patch me|transfer me|put me through|switch me|back to|get me|speak to|talk to|ring room|dial room)\b/.test(
      lower,
    ) ||
    /^(?:please\s+)?(?:connect|patch|transfer|dial|ring|call)\s+(?:me\s+)?(?:to\s+)?(?:room\s+|extension\s+|ext\s+)?(?:0|zero|204|312|409|501|mabel|operator|eddie|clara|croft|doctor|hale|sergeant)\b/.test(
      lower.trim(),
    );

  if (!wantsTransfer) return null;

  if (/\b(mabel|operator|switchboard|front desk|extension zero|ext 0)\b/.test(lower)) {
    return "0";
  }
  if (/\b(204|two oh four|eddie)\b/.test(lower)) {
    return "204";
  }
  if (/\b(312|three twelve|clara|singer)\b/.test(lower)) {
    return "312";
  }
  if (/\b(409|four oh nine|croft|doctor|physician)\b/.test(lower)) {
    return "409";
  }
  if (/\b(501|five oh one|hale|sergeant|penthouse)\b/.test(lower)) {
    return "501";
  }
  return null;
}

function looksFrench(text: string): boolean {
  return /\b(bonjour|bonsoir|qui|avez|vous|français|french|parlez|docteur|couloir|escalier|merci|oui|pourquoi|secret)\b/i.test(
    text,
  );
}

/**
 * Deterministic, streaming interactive NPC adapter so the entire hackathon
 * application—including Conversation Relay token streaming, barge-in abort,
 * live voice switching, French switching, tool calls, and E2E tests—works
 * with zero paid LLM API keys during local development and CI.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly providerName = "mock" as const;
  readonly modelName = "bellweather-deterministic-npc-v1";
  private readonly tokenDelayMs: number;

  constructor(tokenDelayMs = 12) {
    this.tokenDelayMs = tokenDelayMs;
  }

  async streamReply(request: StreamReplyRequest): Promise<StreamReplyResponse> {
    const startTs = Date.now();
    const lastUserMessage =
      [...request.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const lower = lastUserMessage.toLowerCase();
    const toolCallsExecuted: string[] = [];

    let replyText = "";
    let stoppedByTool = false;

    const requestedExt = detectExtensionRequest(lastUserMessage);
    if (requestedExt && requestedExt !== request.extension) {
      const preLine =
        request.extension === "0"
          ? `Right away, Detective, plugging you straight into extension ${requestedExt}. `
          : `Wait—fine, flashing the operator to put you through to ${requestedExt}. `;
      const streamed = await this.emitText(preLine, request);
      if (streamed.aborted) {
        return {
          fullText: streamed.text,
          aborted: true,
          stoppedByTool: false,
          toolCallsExecuted,
          firstTokenLatencyMs: Date.now() - startTs,
        };
      }
      toolCallsExecuted.push("patch_extension");
      const res = await request.executeTool("patch_extension", {
        extension: requestedExt,
        operator_note: `Caller asked to transfer from extension ${request.extension}.`,
      });
      return {
        fullText: streamed.text.trim(),
        aborted: false,
        stoppedByTool: Boolean(res.stopTurnAfterTool),
        toolCallsExecuted,
        firstTokenLatencyMs: Date.now() - startTs,
      };
    }

    switch (request.extension) {
      case "0": {
        if (/(log|ledger|who called|calls tonight|switchboard)/.test(lower)) {
          toolCallsExecuted.push("check_switchboard_log");
          await request.executeTool("check_switchboard_log", { room_filter: "all" });
          replyText =
            "Got my ink ledger right here, Detective! At eleven forty PM, Room four oh nine—Doctor Croft—rang up to Penthouse five oh one, not the other way around, and at twelve oh five Eddie in two oh four begged the desk for a fifth-floor passkey. Want me to patch you into three twelve or four oh nine?";
        } else if (/(text|sms|dossier|summary)/.test(lower)) {
          toolCallsExecuted.push("send_case_dossier_sms");
          const smsRes = await request.executeTool("send_case_dossier_sms", {
            note: "Stay sharp out there, Detective. — Mabel",
          });
          replyText = smsRes.ok
            ? "Sent your case notes right over the wire to your telephone, Detective. Who do you want me to ring next?"
            : "The telegraph wire for SMS is shut off tonight, Detective, so check your live Case Board right in front of you. Want room two oh four, three twelve, four oh nine, or five oh one?";
        } else if (/(callback|tip|informant|bellhop|call me back)/.test(lower)) {
          toolCallsExecuted.push("schedule_informant_callback");
          await request.executeTool("schedule_informant_callback", {
            delay_seconds: 15,
            clue_hint: "Check Doctor Croft's charcoal overcoat by the north service stairs.",
          });
          replyText =
            "[whispering] Keep your receiver close, Detective—the night bellhop promised to ring you back in fifteen seconds with what he saw by the service stairs.";
        } else {
          replyText =
            "I can read tonight's switchboard log or plug your line straight into Eddie in two oh four, Clara in three twelve, Doctor Croft in four oh nine, or Sergeant Hale in five oh one. Dial the digits or say the name!";
        }
        break;
      }

      case "204": {
        if (/(log|12:05|twelve oh five|passkey|front desk|lied|lying|alibi)/.test(lower)) {
          toolCallsExecuted.push("record_contradiction", "record_clue");
          await request.executeTool("record_contradiction", {
            suspect_extension: "204",
            claim: "Eddie claimed he never left Room 204 after 11:30 PM.",
            contradicting_clue_id: "call_log_204_key",
          });
          await request.executeTool("record_clue", {
            clue_id: "eddie_saw_charcoal_coat",
            summary:
              "Eddie confessed he sneaked to the 5th floor at 12:20 AM and saw a tall man in a charcoal overcoat slip into the north service stairwell.",
          });
          replyText =
            "[nervously] Okay, okay, Mabel ratted me out! I went up to five oh one at twelve twenty to beg Uncle Arthur for loan money, nobody answered, and I saw a tall guy in a charcoal overcoat duck into the north service stairs—looked just like Doctor Croft's coat!";
        } else if (request.wasJustInterrupted) {
          replyText =
            "[nervously] Hey, hold on, stop cutting me off! I swear I didn't rob Uncle Arthur—check Mabel's call log if you don't believe me!";
        } else {
          replyText =
            "Look, Detective, I owe some downtown bookies a pile of dough, sure, but I stayed right here in two oh four since eleven thirty! Why don't you ask that fancy Parisian singer in three twelve or the house doctor?";
        }
        break;
      }

      case "312": {
        if (looksFrench(lastUserMessage)) {
          if (request.activeLanguage !== "fr-FR") {
            toolCallsExecuted.push("switch_language");
            await request.executeTool("switch_language", {
              language_code: "fr-FR",
              reason: "Caller addressed Clara Moreau in French.",
            });
          }
          toolCallsExecuted.push("record_clue");
          await request.executeTool("record_clue", {
            clue_id: "clara_french_iou_motive",
            summary:
              "Speaking in French, Clara revealed Arthur held Doctor Croft's $40,000 gambling IOU in the Penthouse 501 safe and planned to expose him at dawn.",
          });
          replyText =
            "[whispering] Mon Dieu, vous parlez français... écoutez-moi bien. Le docteur Croft devait quarante mille dollars à Arthur, et Arthur gardait sa reconnaissance de dette dans le coffre de la suite cinq cent un!";
        } else if (/(english|speak english|back to english)/.test(lower)) {
          if (request.activeLanguage !== "en-US") {
            toolCallsExecuted.push("switch_language");
            await request.executeTool("switch_language", {
              language_code: "en-US",
              reason: "Caller asked Clara to switch back to English.",
            });
          }
          replyText =
            "Of course, Detective—back to English. Doctor Croft visited me at eleven fifteen for my throat, and my brass service-stair passkey vanished the moment he stepped out.";
        } else if (/(motive|debt|iou|gambl|secret|enemy|why|croft|money)/.test(lower)) {
          toolCallsExecuted.push("record_clue");
          await request.executeTool("record_clue", {
            clue_id: "clara_french_iou_motive",
            summary:
              "Clara revealed Doctor Croft owed Arthur $40,000 from baccarat and Arthur kept Croft's signed promissory note inside the 501 safe.",
          });
          replyText =
            "[whispering] Mon Dieu, keep your voice low! Arthur told me Doctor Croft owed him forty thousand dollars from baccarat, and Arthur locked that signed promissory note right inside the five oh one safe!";
        } else if (/(passkey|key|doctor|11:15|eleven fifteen|visit|stair)/.test(lower)) {
          toolCallsExecuted.push("record_clue");
          await request.executeTool("record_clue", {
            clue_id: "clara_missing_passkey",
            summary:
              "Clara's brass service-stair passkey vanished right after Dr. Croft visited Room 312 at 11:15 PM.",
          });
          replyText =
            "[gasp] Wait—Doctor Croft came by my room at eleven fifteen with throat lozenges, and right after he left, my brass backstage service-stair passkey vanished from my vanity! Ask me in French if you want to hear his real secret.";
        } else if (request.wasJustInterrupted) {
          toolCallsExecuted.push("record_clue");
          await request.executeTool("record_clue", {
            clue_id: "clara_missing_passkey",
            summary:
              "Rattled after being interrupted, Clara admitted her brass service passkey disappeared right after Dr. Croft's 11:15 PM visit.",
          });
          replyText =
            "[gasp] Oh! You startled me cutting in like that—fine, I will tell you! Doctor Croft visited my room at eleven fifteen and my brass service-stair passkey disappeared right after he walked out!";
        } else {
          replyText =
            "Bonsoir, Detective. Poor Arthur was a dear friend, and tonight feels wrong—Doctor Croft stopped by my room at eleven fifteen, and ever since, I cannot find my brass service passkey.";
        }
        break;
      }

      case "409": {
        if (/(log|11:40|eleven forty|you called|never called|mabel|lied|contradict)/.test(lower)) {
          toolCallsExecuted.push("record_contradiction");
          await request.executeTool("record_contradiction", {
            suspect_extension: "409",
            claim: "Dr. Croft claimed Arthur Vance called Room 409 for migraine tea.",
            contradicting_clue_id: "call_log_409_to_501",
          });
          replyText =
            "[clears throat] Nonsense—well, perhaps I rang Arthur first as a courtesy to check his blood pressure! Surely a conscientious physician offering chamomile tea is hardly a crime, Detective.";
        } else if (/(chloral|sedative|tea|cufflink|j\.?c\.?|passkey|iou|forty thousand|promissory|gambl)/.test(lower)) {
          toolCallsExecuted.push("record_contradiction");
          const clueId = /cufflink|j\.?c\.?/.test(lower)
            ? "forensic_jc_cufflink"
            : /iou|forty|promissory|gambl/.test(lower)
              ? "clara_french_iou_motive"
              : /passkey/.test(lower)
                ? "clara_missing_passkey"
                : "forensic_chloral_tea";
          await request.executeTool("record_contradiction", {
            suspect_extension: "409",
            claim: "Dr. Croft denied drugging Arthur or entering Penthouse 501.",
            contradicting_clue_id: clueId,
          });
          replyText =
            "[sighs] That meddling singer and that copper in five oh one have wild imaginations! You have no warrant, Detective—if you think you can prove a case against me, go tell Sergeant Hale in five oh one!";
        } else if (request.wasJustInterrupted) {
          replyText =
            "[sarcastic] Do kindly let a physician finish his sentence, Detective. Arthur had a migraine, I offered chamomile tea, and I remained right here in four oh nine.";
        } else {
          replyText =
            "Quite tragic about Arthur's locket, Detective. He rang my room at eleven forty with a dreadful migraine, so I sent up soothing chamomile tea and stayed right here in four oh nine all evening.";
        }
        break;
      }

      case "501": {
        if (/(accuse|arrest|culprit|did it|it was|guilty|cuff)/.test(lower)) {
          const suspectExt: ExtensionId = /\b(204|eddie)\b/.test(lower)
            ? "204"
            : /\b(312|clara)\b/.test(lower)
              ? "312"
              : "409";
          toolCallsExecuted.push("submit_accusation");
          const accRes = await request.executeTool("submit_accusation", {
            suspect_ext: suspectExt,
            motive: lastUserMessage,
            key_evidence: "Detective oral accusation on line 501",
          });
          if (accRes.stopTurnAfterTool) {
            return {
              fullText: String(accRes.data.verdictNarrative ?? ""),
              aborted: false,
              stoppedByTool: true,
              toolCallsExecuted,
              firstTokenLatencyMs: Date.now() - startTs,
            };
          }
          replyText =
            String(accRes.data.verdictNarrative ?? "") ||
            "Got your accusation on the precinct sheet, Detective!";
        } else if (/(teacup|tea|cup|drink|sedative|poison)/.test(lower)) {
          toolCallsExecuted.push("inspect_crime_scene");
          await request.executeTool("inspect_crime_scene", { area: "teacup" });
          replyText =
            "Sniffing the chamomile teacup on Arthur's desk right now—sharp bitter almond kick of prescription chloral hydrate. Only a medical bag carries sedative that pure.";
        } else if (/(safe|locket|portrait|ledger|folder|notes)/.test(lower)) {
          toolCallsExecuted.push("inspect_crime_scene");
          await request.executeTool("inspect_crime_scene", { area: "safe" });
          replyText =
            "Wall safe wasn't forced—it was dialed open after Arthur went under. Sapphire locket's gone, and a red folder marked Private Promissory Notes was slashed clean empty.";
        } else if (/(door|stair|latch|cufflink|exit|balcony)/.test(lower)) {
          toolCallsExecuted.push("inspect_crime_scene");
          await request.executeTool("inspect_crime_scene", { area: "service_door" });
          replyText =
            "Bingo on the north service stairway door! Unlatched with a passkey, and snagged right on the brass hook is a silver cufflink engraved J C with a thread of charcoal wool.";
        } else if (/(desk|blotter|calendar|appointment|paper)/.test(lower)) {
          toolCallsExecuted.push("inspect_crime_scene");
          await request.executeTool("inspect_crime_scene", { area: "desk" });
          replyText =
            "Arthur's blotter has an eight AM note for tomorrow: Deliver Croft promissory note to State Medical Board unless paid in full tonight. That's a mighty heavy motive.";
        } else {
          replyText =
            "Standing right here in Penthouse five oh one, Detective. Say the word and I'll inspect the teacup, the safe, the service door, or the desk—or name who you want me to arrest.";
        }
        break;
      }
    }

    const streamed = await this.emitText(replyText, request);
    return {
      fullText: streamed.text.trim(),
      aborted: streamed.aborted,
      stoppedByTool,
      toolCallsExecuted,
      firstTokenLatencyMs: Date.now() - startTs,
    };
  }

  private async emitText(
    text: string,
    request: StreamReplyRequest,
  ): Promise<{ text: string; aborted: boolean }> {
    const words = text.split(/(\s+)/).filter((part) => part.length > 0);
    let emitted = "";
    for (const chunk of words) {
      if (request.signal.aborted) {
        return { text: emitted, aborted: true };
      }
      emitted += chunk;
      request.onToken(chunk);
      if (this.tokenDelayMs > 0) {
        const ok = await sleep(this.tokenDelayMs, request.signal);
        if (!ok) {
          return { text: emitted, aborted: true };
        }
      }
    }
    return { text: emitted, aborted: false };
  }
}
