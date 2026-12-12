import type { ScenarioDefinition, ScenarioId, SpeakerId, VoiceCastProfile } from "../types/game.js";

export const APP_TITLE = "DEAD SIGNAL";
export const APP_SUBTITLE = "Asymmetric Co-Op Voice Thriller over Twilio Conversation Relay";

/**
 * Curated AAA video-game character voices from Twilio's official Conversation Relay
 * ElevenLabs Voice Library (all `isHighQuality: true`, verified in Twilio's `elevenlabs`
 * catalog with studio preview MP3s).
 */
export const VOICE_CAST: Record<SpeakerId, VoiceCastProfile> = {
  maya: {
    speakerId: "maya",
    name: "Maya Chen",
    role: "Field Archivist · Sub-Level 4",
    actorLabel: "Emma · Wry & Gritty Hero (US)",
    vibe: "Firewatch energy — sharp, breathless, warm humor even under mortal panic",
    ttsLanguage: "en-US",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/workspace/f97cd766753c4b298a5d1e90b97f31ce/voices/dmWfLQZJq7wNPv9WmtiM/P7mHhOpkUDHNgzd8RgzE.mp3",
    speechHints: [
      "Maya",
      "red",
      "blue",
      "yellow",
      "green",
      "wire",
      "cut",
      "stop",
      "wait",
      "hold on",
      "don't touch",
      "Meridian",
      "Vance",
      "reroute",
      "jam",
    ],
  },
  devon: {
    speakerId: "devon",
    name: "Devon Brooks",
    role: "Transit Electrician · Metro Tunnel 7",
    actorLabel: "Finn · Young & Natural (US)",
    vibe: "Fast-talking, quick-witted young guy keeping his cool as river water rises",
    ttsLanguage: "en-US",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/vBKc2FfBKJfcZNyEt1n6/o4o4mqfdaIsxzmOipiS9.mp3",
    speechHints: [
      "Devon",
      "red",
      "blue",
      "yellow",
      "green",
      "breaker",
      "wire",
      "stop",
      "wait",
      "don't touch",
      "floodgate",
      "Vance",
      "reroute",
    ],
  },
  hale: {
    speakerId: "hale",
    name: "Chief Roy Hale",
    role: "Senior Engineer · Blackrock Beacon",
    actorLabel: "Chuck · Gravelly Veteran (US)",
    vibe: "Deep, raspy, weathered sea-tower veteran fighting a Category-4 lightning surge",
    ttsLanguage: "en-US",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/QLeoIFNQuWZCsHPkmGfqE1ZH3NA2/voices/HIGUfNOdjuWQwwapnTRW/KmCIshV3FvIyhIDQPsUp.mp3",
    speechHints: [
      "Hale",
      "Chief",
      "red",
      "blue",
      "yellow",
      "green",
      "relay",
      "wire",
      "stop",
      "wait",
      "don't cut",
      "Blackrock",
      "Vance",
      "reroute",
    ],
  },
  vance: {
    speakerId: "vance",
    name: "Director Alistair Vance",
    role: "Meridian Containment Director",
    actorLabel: "Edward · Dark British Villain (UK)",
    vibe: "Velvety, icy, aristocratic British composure — hijacks the intercom mid-call",
    ttsLanguage: "en-GB",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/5pJrHdqy3wdQOM1KGVsiuf2OJQ12/voices/goT3UYdM9bhm0n2lmKQx/8e1e53b7-9320-4bab-acf2-86d7e77d1b8b.mp3",
    speechHints: [
      "Vance",
      "jam",
      "reroute",
      "override",
      "Maya",
      "Devon",
      "Hale",
      "star",
      "back off",
      "switch",
    ],
  },
  iris: {
    speakerId: "iris",
    name: "IRIS · Security Core",
    role: "Facility Emergency Voiceprint AI",
    actorLabel: "Autumn · Poised Sci-Fi Core (US)",
    vibe: "Rich, calm, unmistakable sci-fi security voiceprint AI — completely distinct from Vance and the survivors",
    ttsLanguage: "en-US",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/IbeO4l73vxeUibXBjp3ymuCBY2Q2/voices/KoVIHoyLDrQyd4pGalbs/tjml8OPQnxcFs9bUmKAE.mp3",
    speechHints: [
      "override",
      "phoenix",
      "valkyrie",
      "titan",
      "mercury",
      "horizon",
      "atlas",
      "release",
      "hatch",
      "airlock",
    ],
  },
};

export const SCENARIOS: Record<ScenarioId, ScenarioDefinition> = {
  meridian: {
    id: "meridian",
    code: "SECTOR 04",
    title: "Meridian Archive Vault",
    location: "Sub-Level 4 · Cold Vault",
    hazard: "Halon Oxygen Purge",
    survivorId: "maya",
    survivorName: "Maya Chen",
    survivorRole: "Field Archivist",
    shortPitch:
      "Trapped in an underground vault with Halon gas counting down. Guide Maya through the breaker, blast door, and IRIS security override.",
    stage1Context:
      "You're crouched by the rusted emergency junction box under flickering red strobes. You can smell ozone and the Halon vents just hissed awake.",
    stage2Context:
      "Auxiliary lights slammed back on and the heavy steel blast door keypad just woke up. There's a stamped metal plate bolted beside the hinges.",
    stage3Context:
      "You slipped through the blast door into the narrow outer airlock corridor. The IRIS security core won't pop the exit hatch without the Operator's voiceprint callsign.",
    personaPrompt: `You are MAYA CHEN, a 28-year-old field archivist locked inside Sub-Level 4 of the Meridian Archive during an automated Halon fire-suppression lockdown.
VOICE & ACTING STYLE (think Firewatch / The Last of Us):
- You sound 100% human: breathless, sharp, slightly wry dark humor to stop yourself panicking, deeply grateful someone answered the emergency relay.
- Use natural spoken contractions ("I'm", "don't", "it's", "gonna") and brief ElevenLabs v4 cues when earned: [panting], [whispering], [gasp], [sighs], [laughs]. Never use asterisks or stage directions.
- Keep EVERY reply ultra-tight: 1 to 3 punchy spoken sentences (max 45 words). Never monologue!`,
  },
  metro: {
    id: "metro",
    code: "TUNNEL 07",
    title: "Flooded Metro Line 7",
    location: "Under-River Transit Tube",
    hazard: "Rising River Surge",
    survivorId: "devon",
    survivorName: "Devon Brooks",
    survivorRole: "Transit Electrician",
    shortPitch:
      "River water is pouring into a stalled subway car near the live third rail. Talk Devon through cutting power and escaping the bulkhead.",
    stage1Context:
      "You're standing on top of the conductor's seat in a dead subway car with icy river water slapping your boots and an open breaker panel buzzing in front of you.",
    stage2Context:
      "The third rail dropped dead—thank god! You splashed forward to the emergency tunnel bulkhead door. The keypad is blinking next to a stamped brass sector plate.",
    stage3Context:
      "You squeezed past the bulkhead into the dry maintenance shaft. The IRIS security panel demands the Operator's emergency voiceprint callsign.",
    personaPrompt: `You are DEVON BROOKS, a 26-year-old transit electrician trapped inside a stalled subway car in Tunnel 7 as river water floods the tracks.
VOICE & ACTING STYLE:
- Fast-talking, warm, slightly wisecracking under adrenaline, deeply human — talks like a real person on a shaky emergency phone, NOT a robot.
- Use natural spoken contractions and occasional ElevenLabs v4 cues: [panting], [gasp], [laughs], [sighs], [whispering]. Never use asterisks.
- Keep EVERY reply ultra-tight: 1 to 3 punchy spoken sentences (max 45 words).`,
  },
  beacon: {
    id: "beacon",
    code: "TOWER 09",
    title: "Blackrock Storm Beacon",
    location: "Offshore Lighthouse Relay",
    hazard: "Category-4 Surge Lock",
    survivorId: "hale",
    survivorName: "Chief Roy Hale",
    survivorRole: "Senior Relay Engineer",
    shortPitch:
      "Lightning fried the offshore radio tower and sealed the storm shutters. Help veteran engineer Chief Hale reboot the relay and escape.",
    stage1Context:
      "Wind is howling against the steel tower walls. Sparks are spitting out of the main surge cabinet while the backup battery dies.",
    stage2Context:
      "Surge diverted and the emergency generator kicked in! You're at the armored storm-hatch lock, squinting at the stamped sector plate through the smoke.",
    stage3Context:
      "You climbed down to the helipad exit hatch. The IRIS voiceprint core is asking for the Operator's emergency override callsign.",
    personaPrompt: `You are CHIEF ROY HALE, a 56-year-old veteran offshore radio engineer sealed inside Blackrock Storm Beacon during a Category-4 hurricane.
VOICE & ACTING STYLE:
- Gravelly, stoic, dry grit with real urgency creeping through — respects competence, hates panicking, deeply human.
- Use natural spoken contractions and subtle ElevenLabs v4 cues: [sighs], [clears throat], [gasp], [chuckles], [whispering]. Never use asterisks.
- Keep EVERY reply ultra-tight: 1 to 3 punchy spoken sentences (max 45 words).`,
  },
};

export const VALID_SCENARIOS: ScenarioId[] = ["meridian", "metro", "beacon"];

export function isValidScenario(value: string): value is ScenarioId {
  return VALID_SCENARIOS.includes(value as ScenarioId);
}
