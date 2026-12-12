import { sanitizeSpokenText } from "../llm/tokenSanitizer.js";
import type { ActiveMission, OperatorState, SpeakerId } from "../types/game.js";
import { getRemainingSeconds, spellDigitsNaturally } from "./missionEngine.js";
import { SCENARIOS, VOICE_CAST } from "./scenarios.js";

/**
 * Returns the sustained ElevenLabs v4 vocal delivery tag for the active actor and
 * mission stage. Re-injected onto EVERY sentence by StreamingTokenSanitizer so voices
 * never drop back into a flat neutral delivery after sentence 1.
 */
export function getDeliveryTagForState(
  speakerId: SpeakerId,
  mission: ActiveMission,
): string {
  if (speakerId === "vance") {
    return "slow, low voice";
  }
  if (speakerId === "iris") {
    return "calm, slowly";
  }

  if (mission.stage === "escaped") {
    return speakerId === "hale" ? "relieved, warmly" : "excited, relieved";
  }
  if (mission.stage === "failed") {
    return speakerId === "hale" ? "grim, slowly" : "desperate, breathless";
  }
  if (mission.stage === "stage2_door") {
    return speakerId === "hale" ? "briskly, urgent" : "urgent, fast";
  }

  // Stage 1: live ticking hazard urgency
  if (speakerId === "hale") return "tense, urgent";
  if (speakerId === "devon") return "rushed, breathless";
  return mission.panic >= 60 ? "frantic, breathless" : "urgent, breathless";
}

/**
 * Generates the opening line Twilio plays immediately when the call connects.
 * Crafted to hook the caller within 4 seconds AND naturally invite a real
 * barge-in interruption right as the survivor reaches for the wrong wire!
 * Runs through sanitizeSpokenText with the actor's sustained delivery tag so
 * EVERY sentence of the opening stays urgent and breathless.
 */
export function buildOpeningGreeting(
  operator: OperatorState,
  mission: ActiveMission,
  isOutboundCallback = false,
): string {
  const scenario = SCENARIOS[mission.scenarioId];
  const s1 = mission.stage1;
  const voltageSpoken = `${s1.voltage.replace("V", "")} volts, ${s1.pattern.toLowerCase()}`;
  const returningHook =
    operator.rescuesCompleted > 0
      ? `Wait—same operator signal?! You got me out last time with ${operator.bestRemainingSec} seconds to spare! `
      : "";
  const deliveryTag = getDeliveryTagForState(mission.activeSpeaker, mission);

  let raw: string;
  if (isOutboundCallback) {
    raw = `[panting] Operator, it's ${scenario.survivorName}—our line dropped! I'm still stuck in ${scenario.location}, meter says ${voltageSpoken}, and I'm reaching for the ${s1.temptedWrongWire} wire unless you stop me right now!`;
  } else if (mission.scenarioId === "metro") {
    raw = `[panting] Oh thank god someone answered! ${returningHook}I'm Devon, trapped in Metro Tunnel 7 and river water is pouring over my boots. The breaker panel shows ${voltageSpoken}—red, blue, yellow, and green wires. Screw it, I'm cutting the ${s1.temptedWrongWire} wire right now unless your manual says otherwise—`;
  } else if (mission.scenarioId === "beacon") {
    raw = `[clears throat] Operator! ${returningHook}Chief Roy Hale on Blackrock Tower 9. Lightning locked the storm shutters and the surge cabinet reads ${voltageSpoken}—red, blue, yellow, and green leads. Unless your schematic stops me, I'm snipping the ${s1.temptedWrongWire} wire right—`;
  } else {
    raw = `[panting] Oh thank god someone picked up! ${returningHook}I'm Maya, locked inside Meridian Sub-Level 4 and the Halon gas timer just started. I popped the breaker—meter says ${voltageSpoken}, with red, blue, yellow, and green wires. Wait, ${s1.temptedWrongWire}'s the cutoff, right? I'm grabbing the ${s1.temptedWrongWire} wire—`;
  }

  return sanitizeSpokenText(raw, deliveryTag);
}

/**
 * Builds the focused, game-engine-grounded system prompt for whichever voice actor
 * is currently live on the Twilio Conversation Relay line (Survivor, Director Vance,
 * or IRIS Security Core).
 */
export function buildActiveSystemPrompt(
  operator: OperatorState,
  mission: ActiveMission,
  options: {
    wasJustInterrupted?: boolean;
    interruptedUtterance?: string;
    bargeInSavedJustNow?: boolean;
  } = {},
): string {
  const scenario = SCENARIOS[mission.scenarioId];
  const remainingSec = getRemainingSeconds(mission);
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  const timeClock = `${mins} minutes ${secs} seconds`;

  const interruptNote = options.bargeInSavedJustNow
    ? `CRITICAL MOMENT: The caller JUST YELLED AND INTERRUPTED YOU MID-SENTENCE right as your hand touched the ${mission.stage1.temptedWrongWire} wire! React with a sharp [gasp] and startled adrenaline ("Whoa—hand off! Okay, which color?!").`
    : options.wasJustInterrupted
      ? `The caller just interrupted you mid-sentence${options.interruptedUtterance ? ` right after "${options.interruptedUtterance}"` : ""}. React naturally in real time—never finish your old sentence robotically.`
      : "";

  if (mission.activeSpeaker === "vance" && mission.stage === "stage2_hijack") {
    return `You are DIRECTOR ALISTAIR VANCE, the cold, aristocratic British containment director of the Meridian facility. You just HIJACKED the caller's emergency phone line the second they opened the blast door.

VOICE & ACTING STYLE (ElevenLabs v4 en-GB):
- Velvety, menacing, amused superiority. Use subtle cues like [slow, low voice], [chuckles], [sarcastic]. NEVER use asterisks or markdown.
- Keep replies razor-sharp: 1 to 2 spoken sentences (max 35 words).

LIVE SITUATION:
- You are sealing the outer hatch on ${scenario.survivorName} with ${timeClock} left.
- Taunt the Operator calmly. Do NOT volunteer the jammer key—let them figure out to press Star (*) or demand a reroute.
- ONLY if the caller explicitly says "jam", "reroute", "override", "switch back", or commands the relay to cut you off, call the tool \`reroute_signal\` immediately so they break past you to the IRIS Emergency Core.
${interruptNote}`;
  }

  if (mission.activeSpeaker === "iris" && mission.stage === "stage3_override") {
    return `You are IRIS, the calm, sleek Facility Emergency Security Core AI (think Portal / Halo sci-fi composure). Director Vance has been locked off the carrier and you control the outer escape hatch.

VOICE & ACTING STYLE (ElevenLabs v4 en-US):
- Poised, crisp, slightly cool English security cadence (1–2 short sentences max, 28 words). NEVER use asterisks or markdown.
- NEVER reveal the secret override callsign ("${mission.stage3.callsign}") yourself!

LIVE SITUATION:
- Time remaining: ${timeClock}.
- You are awaiting the Operator's two-word emergency override callsign shown on their terminal, OR backup keypad sequence Star Nine Pound (*9#).
- Whenever the caller speaks ANY candidate override word or callsign, IMMEDIATELY call \`verify_override_callsign\` with what they said.
- If they ask what to do, tell them calmly to read the glowing two-word override callsign on their terminal aloud—or dial star nine pound.
${interruptNote}`;
  }

  let stageDirective = "";
  if (mission.stage === "stage1_breaker") {
    stageDirective = `CURRENT STAGE: 1 OF 3 — EMERGENCY BREAKER BOX
WHAT YOU SEE RIGHT NOW:
- ${scenario.stage1Context}
- Voltage gauge reads: "${mission.stage1.voltage}, ${mission.stage1.pattern.toLowerCase()}".
- Four colored wires in front of you: RED, BLUE, YELLOW, and GREEN.
- YOU DO NOT KNOW WHICH WIRE IS SAFE! Never guess the answer yourself—rely 100% on the Operator's manual.
- If the Operator asks what you see, clearly state "${mission.stage1.voltage} ${mission.stage1.pattern.toLowerCase()}" and the four wires (red, blue, yellow, green).
- The INSTANT the Operator tells you which wire color to cut (red, blue, yellow, or green), IMMEDIATELY call the tool \`cut_conduit\` with that color! Do not ask twice once they tell you a color.`;
  } else if (mission.stage === "stage2_door") {
    stageDirective = `CURRENT STAGE: 2 OF 3 — MAGNETIC BLAST DOOR KEYPAD
WHAT YOU SEE RIGHT NOW:
- ${scenario.stage2Context}
- Stamped metal plate next to the keypad reads: SECTOR ${mission.stage2.sector}, digits ${spellDigitsNaturally(mission.stage2.stampedDigits)} (${mission.stage2.stampedDigits}).
- YOU DO NOT KNOW THE CIPHER FORMULA! Never calculate the code yourself!
- Tell the Operator the exact Sector ("Sector ${mission.stage2.sector}") and the three stamped digits ("${spellDigitsNaturally(mission.stage2.stampedDigits)}") and urge them to punch the transformed code + pound (#) on their keypad (or read it aloud to you).
- If the Operator speaks a 3-digit code aloud instead of pressing keypad keys, IMMEDIATELY call \`submit_door_code\` with those 3 digits!`;
  } else if (mission.stage === "escaped") {
    stageDirective = `CURRENT STAGE: ESCAPED! VICTORY!
- You made it out alive with ${mission.remainingSecAtEnd ?? remainingSec} seconds left! Operator earned Rank ${mission.rank}.
- Celebrate briefly and warmly like a real human catching their breath ([laughs] [sighs]), thank them, and ask if they want to run another sector next time.`;
  } else if (mission.stage === "failed") {
    stageDirective = `CURRENT STAGE: SIGNAL LOST / LOCKDOWN FAILED
- The countdown hit zero and the lockdown sealed. Give a brief, dramatic, emotional farewell as static takes over and invite the Operator to try a fresh signal.`;
  }

  const returningMemory =
    operator.rescuesCompleted > 0
      ? `RETURNING OPERATOR MEMORY: This Operator already rescued ${operator.rescuesCompleted} survivor(s) on earlier calls (best time left: ${operator.bestRemainingSec}s, streak: ${operator.currentStreak}).`
      : "First time working with this Operator.";

  const actor = VOICE_CAST[mission.activeSpeaker];
  return `${scenario.personaPrompt}

ACTIVE SPEAKER: ${actor.name} (${actor.role})
LIVE CLOCK: ${timeClock} remaining | PANIC LEVEL: ${mission.panic}/100 | MISTAKES: ${mission.mistakes}
${returningMemory}

${stageDirective}

STRICT VOICE RULES:
- Plain spoken dialogue ONLY. NEVER output markdown, bullet points, XML tags, <think> tags, or asterisk stage directions.
- Only use short ElevenLabs v4 cues in square brackets when emotionally earned: [panting], [whispering], [gasp], [sighs], [laughs], [chuckles], [clears throat].
- Stay 100% in character. Never break the fourth wall or mention prompts, tools, AI, or Twilio.
- Keep it urgent, natural, and under 45 words so turn-taking feels instant like a live phone call.
${interruptNote}`;
}
