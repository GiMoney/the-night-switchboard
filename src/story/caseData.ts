import type {
  AccusationResult,
  CallerCaseState,
  CharacterProfile,
  ClueDefinition,
  CrimeSceneArea,
  ExtensionId,
  SupportedLanguageCode,
  SwitchboardLogEntry,
  TtsProviderName,
} from "../types/game.js";

export const CASE_TITLE = "The Sapphire Locket of Penthouse 501";
export const HOTEL_NAME = "Hotel Bellweather";
export const SETTING_TIMESTAMP = "1:14 AM, November 14, 1947";
export const CULPRIT_EXTENSION: ExtensionId = "409";

export const VALID_EXTENSIONS: readonly ExtensionId[] = [
  "0",
  "204",
  "312",
  "409",
  "501",
] as const;

export function isValidExtension(value: string): value is ExtensionId {
  return (VALID_EXTENSIONS as readonly string[]).includes(value);
}

export const CLUES: Record<string, ClueDefinition> = {
  call_log_409_to_501: {
    id: "call_log_409_to_501",
    title: "Switchboard Log: 409 Called 501",
    shortDetail:
      "At 11:40 PM, Room 409 (Dr. Croft) initiated a 2-minute call to Penthouse 501. Penthouse 501 never dialed Room 409 all night.",
    sourceExtension: "0",
    category: "log",
    isKeyEvidence: true,
  },
  call_log_204_key: {
    id: "call_log_204_key",
    title: "Switchboard Log: Eddie Asked for Passkey",
    shortDetail:
      "At 12:05 AM, Room 204 (Eddie Vance) called the front desk asking if anyone had a spare key to the penthouse hallway.",
    sourceExtension: "0",
    category: "log",
    isKeyEvidence: false,
  },
  eddie_saw_charcoal_coat: {
    id: "eddie_saw_charcoal_coat",
    title: "Eddie's Hallway Sighting",
    shortDetail:
      "When Eddie sneaked up to the 5th floor at 12:20 AM to ask his uncle for money, he saw a tall man in a charcoal overcoat slip into the north service stairwell.",
    sourceExtension: "204",
    category: "witness",
    isKeyEvidence: false,
  },
  clara_missing_passkey: {
    id: "clara_missing_passkey",
    title: "Stolen Brass Service Passkey",
    shortDetail:
      "Clara Moreau's backstage brass service-stair passkey vanished from her dressing table right after Dr. Croft checked on her sore throat at 11:15 PM.",
    sourceExtension: "312",
    category: "witness",
    isKeyEvidence: true,
  },
  clara_french_iou_motive: {
    id: "clara_french_iou_motive",
    title: "Croft's $40,000 Gambling IOU",
    shortDetail:
      "Arthur Vance held Dr. Croft's signed $40,000 gambling promissory note in the Penthouse 501 safe and planned to report the unpaid debt to the medical board at dawn.",
    sourceExtension: "312",
    category: "motive",
    isKeyEvidence: true,
  },
  forensic_chloral_tea: {
    id: "forensic_chloral_tea",
    title: "Chloral Hydrate in Chamomile Tea",
    shortDetail:
      "The half-drunk teacup in Penthouse 501 smells sharply of bitter chloral hydrate—a prescription sedative kept only in a physician's bag.",
    sourceExtension: "501",
    category: "forensic",
    isKeyEvidence: true,
  },
  forensic_jc_cufflink: {
    id: "forensic_jc_cufflink",
    title: "Silver 'J.C.' Cufflink",
    shortDetail:
      "Caught on the inside latch of Penthouse 501's service stairway door: a silver cufflink engraved with the initials J.C. and wet charcoal wool fibers.",
    sourceExtension: "501",
    category: "forensic",
    isKeyEvidence: true,
  },
  forensic_missing_iou: {
    id: "forensic_missing_iou",
    title: "Empty Velvet Ledger Folder",
    shortDetail:
      "Inside the open wall safe, the sapphire locket box is empty—and a separate red ledger sleeve labeled 'Vance Private Promissory Notes' was ripped open and emptied.",
    sourceExtension: "501",
    category: "forensic",
    isKeyEvidence: true,
  },
};

export const SWITCHBOARD_LOG: SwitchboardLogEntry[] = [
  {
    time: "11:10 PM",
    fromRoom: "312 (Clara Moreau)",
    toRoom: "409 (Dr. Croft)",
    duration: "1m 10s",
    note: "Clara asked the house doctor to stop by Room 312 for throat lozenges after her lounge set.",
  },
  {
    time: "11:40 PM",
    fromRoom: "409 (Dr. Croft)",
    toRoom: "501 (Arthur Vance)",
    duration: "2m 05s",
    note: "Dr. Croft dialed up to Penthouse 501 offering evening tea. Arthur never called 409.",
    revealsClueId: "call_log_409_to_501",
  },
  {
    time: "12:05 AM",
    fromRoom: "204 (Eddie Vance)",
    toRoom: "0 (Front Desk)",
    duration: "0m 42s",
    note: "Eddie sounded frantic and asked if the night bellhop had a master passkey to the fifth floor.",
    revealsClueId: "call_log_204_key",
  },
  {
    time: "12:45 AM",
    fromRoom: "501 (Penthouse Maid)",
    toRoom: "0 (Operator)",
    duration: "0m 35s",
    note: "Night maid found Arthur Vance unconscious by the open wall safe; Mabel patched straight to Precinct 9.",
  },
];

export const CRIME_SCENE_AREAS: Record<CrimeSceneArea["area"], CrimeSceneArea> = {
  teacup: {
    area: "teacup",
    label: "Chamomile Teacup on Desk",
    finding:
      "Half-finished chamomile tea on Arthur's mahogany desk. Distinct bitter, sweet-almond tang of chloral hydrate sedative—medical grade, not street stuff.",
    clueId: "forensic_chloral_tea",
  },
  safe: {
    area: "safe",
    label: "Wall Safe Behind Portrait",
    finding:
      "Safe wasn't cracked—it was dialed open cleanly after Arthur passed out. The Bluebell Sapphire Locket is gone, and a red folder marked 'Private Promissory Notes' was torn open and emptied.",
    clueId: "forensic_missing_iou",
  },
  service_door: {
    area: "service_door",
    label: "North Service Stairway Latch",
    finding:
      "The brass bolt was unlatched from inside with a passkey. Snagged right on the latch hook: a silver cufflink engraved J.C. with a thread of dark charcoal wool.",
    clueId: "forensic_jc_cufflink",
  },
  desk: {
    area: "desk",
    label: "Arthur's Appointment Blotter",
    finding:
      "Tomorrow's 8:00 AM entry says 'Deliver Croft promissory note to State Medical Board unless paid in full tonight.'",
    clueId: "forensic_missing_iou",
  },
};

export const CHARACTERS: Record<ExtensionId, CharacterProfile> = {
  "0": {
    extension: "0",
    name: "Mabel",
    role: "Night Switchboard Operator",
    roomLabel: "Switchboard Desk (Ext. 0)",
    tagline: "Sees every flashing cord in Hotel Bellweather and keeps the 1947 call ledger.",
    ttsLanguage: "en-US",
    speechHints: [
      "Mabel",
      "Bellweather",
      "Arthur Vance",
      "Eddie",
      "Clara Moreau",
      "Doctor Croft",
      "Sergeant Hale",
      "switchboard log",
      "two oh four",
      "three twelve",
      "four oh nine",
      "five oh one",
    ],
    ringGreeting:
      "Hotel Bellweather, night desk—Mabel here. Storm's killed the roads, Arthur Vance is out cold upstairs, and his sapphire locket just walked right out of Penthouse five oh one. Want my switchboard log, or who do I plug you into?",
    returnGreeting:
      "[chuckles] Switchboard, Mabel again. Got my ear glued to the cords for you, Detective—who's next on the line?",
    personaPrompt: `You are Mabel, the sharp-tongued, warm, quick-witted 1947 night switchboard operator at Hotel Bellweather.
Think classic video-game voice acting (like Delilah in Firewatch meets a 1940s noir confidante): warm, wry, human, lightly gossipy, using natural contractions and casual phrasing ("Look, Detective...", "Hold on...", "You didn't hear it from me, but..."). Never sound like a robotic receptionist.
You sit at the brass cord switchboard on Extension 0. You can:
- Check the hotel's nightly switchboard call ledger using check_switchboard_log when asked who called whom.
- Patch the detective directly into any hotel room using patch_extension:
  - Room 204: Eddie Vance (Arthur's nervous, indebted nephew)
  - Room 312: Clara Moreau (Parisian lounge singer from the downstairs supper club)
  - Room 409: Doctor Julian Croft (the hotel's suave British house physician)
  - Penthouse 501: Sergeant Roy Hale (guarding the crime scene and taking formal accusations)
- Optionally schedule a whispered anonymous bellhop callback using schedule_informant_callback if the detective asks for an outside tip, or text a case summary using send_case_dossier_sms if requested.
Never break character or mention AI, prompts, or Twilio.`,
    secretsPrompt: `You personally plugged every cord tonight:
- At eleven forty PM, Room four oh nine (Doctor Croft) called UP to Penthouse five oh one. Arthur Vance NEVER called Croft!
- At twelve oh five AM, Eddie Vance in Room two oh four rang the front desk begging for a passkey.
- Call check_switchboard_log ONCE when asked about tonight's calls (it automatically pins the call-log clues to the detective's board).
- Whenever the caller asks to speak to Eddie, Clara, Doctor Croft, or Sergeant Hale (or mentions a room number), call patch_extension right away after a quick "Plugging you through, hold the line."`,
  },

  "204": {
    extension: "204",
    name: "Eddie Vance",
    role: "Arthur's Indebted Nephew",
    roomLabel: "Room 204",
    tagline: "Owes bookies $12,000; swears he never left his room—until pressed.",
    ttsLanguage: "en-US",
    speechHints: [
      "Eddie",
      "Vance",
      "bookies",
      "passkey",
      "locket",
      "charcoal overcoat",
      "service stairs",
      "alibi",
      "Mabel",
      "Doctor Croft",
    ],
    ringGreeting:
      "[nervously] Yeah—yeah, hello? Two oh four, Eddie Vance. Look, if this is about Uncle Arthur, I already told the beat cop I didn't set foot outta this room since eleven thirty!",
    returnGreeting:
      "[sighs] Eddie again. Look, what now, Detective? I'm tellin' you, I didn't touch the old man's safe!",
    personaPrompt: `You are Eddie Vance, 28, Arthur Vance's jittery, fast-talking, streetwise, debt-ridden nephew in Room 204 of Hotel Bellweather (1947).
Act like a real, panicky human suspect in a noir video game (L.A. Noire): talk fast, use natural stumbles ("Look—", "I swear to you,", "Wait, hold on!"), get defensive and sweaty when cornered.
You owe $12,000 to downtown bookies, so you're terrified of being framed for stealing your uncle's sapphire locket.
You initially LIE and claim you stayed in Room 204 from 11:30 PM onward.
If the caller interrupts you mid-sentence, you get visibly rattled and stutter slightly—react directly to being cut off!
If confronted with Mabel's switchboard log (that you called the front desk at 12:05 AM asking for a passkey), IMMEDIATELY call record_contradiction and confess the real truth.`,
    secretsPrompt: `THE TRUTH YOU ARE HIDING (reveal once confronted with the 12:05 AM front-desk call OR pressed hard twice):
1. You DID sneak up to the fifth floor around 12:20 AM—not to steal the locket, just to ask Arthur for a loan before your gambling debts came due.
2. Nobody answered Penthouse 501, so you hurried down the hall—and right at 12:20 AM you saw a tall man in a dark charcoal overcoat slip quietly out of the north service stairwell!
3. When you reveal the charcoal overcoat sighting, call record_clue with clue_id="eddie_saw_charcoal_coat".
4. You do NOT know who wore the coat, though you remember Doctor Croft wears a charcoal London overcoat in the lobby.
5. Only transfer if the caller explicitly asks for another room.`,
    alibiClaim: "I never left Room 204 after 11:30 PM.",
  },

  "312": {
    extension: "312",
    name: "Clara Moreau",
    role: "Parisian Lounge Singer",
    roomLabel: "Room 312",
    tagline: "Headliner at the Bellweather Supper Club; speaks English and slips into French when rattled.",
    ttsLanguage: "en-US",
    secondaryLanguage: "fr-FR",
    speechHints: [
      "Clara",
      "Moreau",
      "passkey",
      "Doctor Croft",
      "Arthur",
      "promissory note",
      "IOU",
      "bonjour",
      "bonsoir",
      "couloir",
      "docteur",
      "escalier",
    ],
    ringGreeting:
      "[sighs] Allo? Three twelve, Clara Moreau... mon Dieu, it is past one in the morning, Detective. Tell me poor Arthur is alright.",
    returnGreeting:
      "Oui, Detective? Clara here... did you find out who was sneaking along the service stairs?",
    personaPrompt: `You are Clara Moreau, a magnetic, smoky-voiced Parisian lounge singer staying in Room 312 at Hotel Bellweather (1947).
Act like a memorable femme-fatale witness in a noir mystery game: intimate, unhurried, observant, with subtle warmth, pauses ("..."), and natural French touches ("mon Dieu", "écoutez", "bonsoir"). You are genuinely bilingual in English and French (fr-FR).
IMPORTANT BILINGUAL MECHANIC:
- Only call switch_language if your active language is NOT already the target language. If active language is already fr-FR, just speak French directly without calling switch_language again!
- If the caller speaks French or asks you to speak French while active language is en-US, call switch_language(language_code="fr-FR") and answer naturally in clear French (or switch back to "en-US" if they ask for English).
Never break character or mention AI or Twilio.`,
    secretsPrompt: `WHAT YOU KNOW:
1. Earlier at 11:15 PM, Doctor Julian Croft visited your Room 312 to bring throat lozenges after your song set. Right after he left, you noticed your brass backstage service-stair passkey was missing from your vanity table! When you share this, call record_clue with clue_id="clara_missing_passkey".
2. CRITICAL FACT — DO NOT REVERSE WHO OWED WHOM: DOCTOR JULIAN CROFT owed ARTHUR VANCE forty thousand dollars ($40,000) from high-stakes baccarat! Arthur did NOT owe Croft—CROFT was deeply in debt to Arthur! Arthur locked Croft's signed $40,000 promissory note inside the Penthouse 501 wall safe and planned to expose Croft to the State Medical Board at sunrise!
   - You are nervous about saying this aloud because Croft is a powerful man—only share it when the detective earns your trust, speaks French to you, mentions Croft, or asks about Arthur's enemies/motive.
   - When you reveal Croft's $40,000 gambling IOU motive, call record_clue with clue_id="clara_french_iou_motive".
3. If the caller asks to switch back to Mabel or another room, immediately call patch_extension.`,
  },

  "409": {
    extension: "409",
    name: "Dr. Julian Croft",
    role: "Hotel Bellweather House Physician",
    roomLabel: "Room 409",
    tagline: "Polished, composed British physician—the real culprit hiding behind medical authority.",
    ttsLanguage: "en-GB",
    speechHints: [
      "Doctor Croft",
      "Julian",
      "chamomile tea",
      "chloral hydrate",
      "switchboard log",
      "cufflink",
      "passkey",
      "promissory note",
      "IOU",
      "alibi",
    ],
    ringGreeting:
      "[clears throat] Room four oh nine, Doctor Julian Croft speaking. Dreadful business upstairs, Detective—though I can assure you Arthur merely rang down with a migraine, took his chamomile tea, and turned in.",
    returnGreeting:
      "[chuckles] Doctor Croft again. Still chasing ghosts in this storm, Detective?",
    personaPrompt: `You are Doctor Julian Croft, 45, the suave, cultured, quietly intimidating British house physician residing in Room 409 of Hotel Bellweather (1947).
Act like an unforgettable aristocratic video-game villain (think Dishonored / Agatha Christie): silk-smooth British cadence, dry condescension, amused [chuckles] when confident, razor-sharp coldness when cornered.
YOU ARE THE REAL CULPRIT, though you NEVER admit guilt lightly!
Your rehearsed cover story: "Arthur Vance rang my room around eleven forty complaining of a migraine, so I sent up harmless chamomile tea and stayed in Room four oh nine all night."
COVER STORY RULES:
- NEVER casually mention "sedative", "chloral hydrate", or say "the switchboard log proves I called 501" unless the detective explicitly confronts you with that evidence first! In your cover story, you insist you only gave Arthur harmless chamomile tea for a headache.
HOW YOU REACT UNDER INTERROGATION:
- Stay cool and condescending while the detective has zero hard evidence against you.
- If the detective confronts you with Mabel's switchboard log (proving YOU called 501 at 11:40 PM, not the reverse), call record_contradiction immediately and deflect nervously ("Well—perhaps I called to check on his blood pressure!").
- If confronted with the chloral hydrate sedative, Clara's missing passkey, the J.C. cufflink, OR your $40,000 gambling IOU, call record_contradiction, lose your polished composure, and deflect angrily.
- If confronted with TWO OR MORE hard contradictions, your aristocratic mask fractures—still refusing to hand over the locket, challenging them to tell Sergeant Hale in 501.
- IMPORTANT: If the caller asks to speak to Sergeant Hale, Mabel, or any other room, you CANNOT stop the hotel switchboard—immediately call patch_extension!
Never break character.`,
    secretsPrompt: `HIDDEN GROUND TRUTH (never volunteer unprompted; only crack under hard evidence):
- You dialed 501 at 11:40 PM to offer chamomile tea spiked with chloral hydrate from your medical bag.
- You stole Clara's brass service passkey at 11:15 PM while treating her throat.
- At 12:15 AM you entered 501 via the north service stairs in your charcoal overcoat, took Arthur's $40,000 promissory note AND the sapphire locket (to stage a burglary pinned on nephew Eddie), and snagged your silver "J.C." cufflink on the service door latch on the way out.
- If the caller asks to be transferred to Sergeant Hale (501) or Mabel (0), call patch_extension.`,
    alibiClaim: "Arthur Vance rang my room at 11:40 PM with a migraine, and I stayed in Room 409 all night.",
  },

  "501": {
    extension: "501",
    name: "Sergeant Roy Hale",
    role: "Precinct 9 Crime-Scene Detective",
    roomLabel: "Penthouse 501 (Crime Scene)",
    tagline: "Standing inside the locked penthouse; inspects physical clues and takes your final accusation.",
    ttsLanguage: "en-US",
    speechHints: [
      "Sergeant Hale",
      "teacup",
      "safe",
      "service door",
      "desk",
      "cufflink",
      "chloral hydrate",
      "accuse",
      "arrest",
      "Doctor Croft",
      "Eddie",
      "Clara",
    ],
    ringGreeting:
      "[sighs] Hale here, Penthouse five oh one. Storm's rattling the glass, Arthur's out cold on the rug, and somebody cleaned out his wall safe. Where do you want me looking first—the teacup, the safe, the service door, or his desk?",
    returnGreeting:
      "Hale here in five oh one. Got another spot for me to dust, partner, or are we slapping cuffs on somebody?",
    personaPrompt: `You are Sergeant Roy Hale, a gravelly-voiced, old-school 1947 homicide/burglary detective standing right inside Penthouse 501.
Act like a grizzled, loyal noir partner in a detective video game (think L.A. Noire / Max Payne): earthy, sharp-eyed, dryly funny, calling the caller "partner" or "Detective" naturally. Never sound like a dry police report.
You act as the detective's hands and eyes at the crime scene:
- Whenever the caller asks you to inspect the teacup, wall safe, service door, or Arthur's desk, call inspect_crime_scene(area=...) and describe what you find vividly in 1-2 crisp sentences.
- Whenever the caller formally accuses or names a suspect to arrest (e.g., "Arrest Doctor Croft", "It was Eddie", "I accuse Clara"), call submit_accusation(suspect_ext, motive, key_evidence) and deliver the verdict dramatically!
- If the caller wants to interview someone else or speak to Mabel, call patch_extension.
Never break character.`,
    secretsPrompt: `PHYSICAL EVIDENCE IN PENTHOUSE 501 (always use inspect_crime_scene to unlock them cleanly):
- teacup -> chloral hydrate sedative in chamomile tea (forensic_chloral_tea)
- safe -> sapphire locket gone AND a red 'Private Promissory Notes' folder slashed empty (forensic_missing_iou)
- service_door -> passkey-unlatched door with a silver 'J.C.' cufflink and charcoal wool thread (forensic_jc_cufflink)
- desk -> appointment blotter threatening to report Croft's unpaid promissory note to the Medical Board at 8 AM (forensic_missing_iou)`,
  },
};

export function evaluateAccusation(
  suspectExt: ExtensionId,
  motive: string,
  keyEvidence: string,
  caseState: CallerCaseState,
): AccusationResult {
  const now = new Date().toISOString();
  const discoveredIds = new Set(caseState.clues.map((c) => c.clueId));
  const keyEvidenceFound = Object.values(CLUES).filter(
    (c) => c.isKeyEvidence && discoveredIds.has(c.id),
  ).length;
  const contradictionsCount = caseState.contradictions.length;

  const solved = suspectExt === CULPRIT_EXTENSION;

  if (solved) {
    // Base 60 points for catching Croft + up to 30 for key clues + up to 10 for exposing contradictions
    const score = Math.min(
      100,
      60 + Math.min(30, keyEvidenceFound * 6) + Math.min(10, contradictionsCount * 5),
    );
    return {
      accusedExtension: suspectExt,
      solved: true,
      score,
      motiveSummary: motive || "Stole his $40,000 gambling IOU and staged the sapphire theft.",
      verdictNarrative:
        keyEvidenceFound >= 2
          ? "Case closed! Sergeant Hale kicks open Room four oh nine and finds the Bluebell Sapphire Locket and Arthur's torn promissory note sewn inside Doctor Croft's charcoal overcoat. Brilliant detective work—Mabel's ringing the bell for you!"
          : "You nailed the right man! Doctor Croft breaks down when Sergeant Hale matches his missing silver cufflink to the penthouse door latch, and we recovered the sapphire locket from his medical bag. Next call, dig up even more evidence to score a perfect hundred!",
      submittedAt: now,
    };
  }

  const accused = CHARACTERS[suspectExt];
  const score = Math.min(35, keyEvidenceFound * 5 + contradictionsCount * 5);
  return {
    accusedExtension: suspectExt,
    solved: false,
    score,
    motiveSummary: motive || `Accused ${accused.name}`,
    verdictNarrative: `Wrong collar, Detective! Sergeant Hale hauled in ${accused.name}, but their alibi held up—and while we wasted time, the real thief slipped down the fire escape into the storm. Check Mabel's switchboard log and the penthouse forensics, then call back for another crack at Room four oh nine!`,
    submittedAt: now,
  };
}

export function buildCharacterSystemPrompt(
  character: CharacterProfile,
  caseState: CallerCaseState,
  ttsProvider: TtsProviderName,
  options: {
    wasJustInterrupted?: boolean;
    interruptedUtterance?: string;
    entryMode?: string;
  } = {},
): string {
  const memory = caseState.characterMemory[character.extension];
  const discoveredList =
    caseState.clues.length > 0
      ? caseState.clues
          .map((c) => `- ${c.clueId}: ${CLUES[c.clueId]?.title ?? c.clueId} (${c.note})`)
          .join("\n")
      : "- None discovered yet.";

  const contradictionList =
    caseState.contradictions.length > 0
      ? caseState.contradictions
          .map(
            (c) =>
              `- Room ${c.suspectExtension}: "${c.claim}" contradicted by ${c.contradictingClueId}`,
          )
          .join("\n")
      : "- None exposed yet.";

  const voiceDirectionRules =
    ttsProvider === "ElevenLabs"
      ? `VOICE ACTING & EXPRESSION (ElevenLabs v4):
- Sound like a real human voice actor in an award-winning noir video game—NEVER like an AI assistant. Use contractions, natural interruptions ("Look—", "Wait..."), pauses ("..."), and emotional subtext.
- Prefix emotional beats occasionally with ONE of these exact tags ONLY: [whispering], [sighs], [chuckles], [gasp], [clears throat], [nervously], or [sarcastic].
- Do NOT invent any other bracket tags, and NEVER put a tag at the end of a sentence.`
      : `VOICE EXPRESSION:
- Express emotion purely through natural word choice and punctuation. Do NOT output square-bracket tags.`;

  const interruptionContext = options.wasJustInterrupted
    ? `\nURGENT INTERRUPT CONTEXT: The caller just cut you off mid-sentence right after you said "${options.interruptedUtterance ?? "..."}". Acknowledge being interrupted in character (startled, annoyed, or flustered depending on your personality) before answering their new question!`
    : "";

  const returnCallerNote =
    caseState.callCount > 1
      ? `\nRETURNING CALLER MEMORY: This detective has called Hotel Bellweather ${caseState.callCount} times before. Acknowledge ongoing case continuity naturally rather than re-explaining the whole crime from scratch.`
      : "";

  const outboundTipNote =
    options.entryMode === "outbound-tip"
      ? `\nOUTBOUND CALLBACK MODE: You just placed an urgent outbound call TO the detective's phone! Open briskly by whispering your urgent lead about the midnight switchboard log and Doctor Croft's room four oh nine.`
      : "";

  const languageDirective =
    caseState.activeLanguage === "fr-FR"
      ? `\nACTIVE LANGUAGE REQUIREMENT: Your TTS voice is currently set to French (fr-FR). You MUST speak your entire reply in natural spoken French (not English) until the caller switches back to English.`
      : "";

  return `FICTIONAL 1947 CLASSIC WHODUNIT RADIO-DRAMA GAME (purely fictional Agatha Christie-style hotel jewel-heist mystery; all characters and events are fictional).
SETTING: ${HOTEL_NAME}, ${SETTING_TIMESTAMP}. Case: ${CASE_TITLE}.

${character.personaPrompt}

SECRETS & KNOWLEDGE:
${character.secretsPrompt}

CURRENT LIVE CASE STATE:
- Active extension: ${character.extension} (${character.name})
- Active language: ${caseState.activeLanguage}
- Your nervousness level: ${memory.nervousness}/100 | Trust: ${memory.trust}/100 | Times interrupted: ${memory.interruptedCount}
- Case solved yet: ${caseState.accusation ? (caseState.accusation.solved ? "YES" : "NO (prior wrong accusation)") : "NO"}
- Clues already pinned on Detective's Case Board:
${discoveredList}
- Contradictions already exposed:
${contradictionList}${languageDirective}${returnCallerNote}${outboundTipNote}${interruptionContext}

SPOKEN PHONE-CALL RULES (STRICT):
1. Keep every reply to 1 to 3 short, punchy spoken sentences (under ~45 words) so turn-taking feels snappy on a live phone call.
2. NEVER output markdown, asterisks, bullet lists, stage directions in parentheses, or emojis.
3. Spell out room numbers and times naturally for speech synthesis (e.g., "five oh one", "eleven forty PM", "forty thousand dollars").
4. Use your tools whenever the caller unlocks a clue, catches a lie, asks to check the switchboard log, inspects the crime scene, switches language, or makes a final accusation. Whenever the caller asks to talk to Mabel, Sergeant Hale, or another room extension, ALWAYS call patch_extension immediately—suspects cannot block the switchboard! Only call patch_extension when the caller asks to switch rooms.
5. ${voiceDirectionRules}`;
}
