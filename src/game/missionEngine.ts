import crypto from "node:crypto";
import type {
  ActiveMission,
  CipherSector,
  ScenarioId,
  Stage1BreakerPuzzle,
  Stage2DoorPuzzle,
  Stage3AirlockPuzzle,
  WireColor,
} from "../types/game.js";
import { SCENARIOS } from "./scenarios.js";

export const DEFAULT_TIME_BUDGET_SEC = 240; // 4:00 thrilling live countdown
export const MISTAKE_PENALTY_SEC = 30;

export interface BreakerRule {
  voltage: Stage1BreakerPuzzle["voltage"];
  pattern: Stage1BreakerPuzzle["pattern"];
  correctWire: WireColor;
  temptedWrongWire: WireColor;
  manualHint: string;
}

/**
 * Deterministic schematic truth table displayed on the Operator's Emergency Manual.
 * Every call picks one condition at random — the survivor sees ONLY the meter & wires,
 * never this table, while the Operator sees ONLY this table, never the room!
 */
export const BREAKER_RULES: BreakerRule[] = [
  {
    voltage: "120V",
    pattern: "SPARKING",
    correctWire: "amber",
    temptedWrongWire: "red",
    manualHint: "Cut AMBER (grounding shunt). Never touch Red on live sparks.",
  },
  {
    voltage: "240V",
    pattern: "PULSING",
    correctWire: "red",
    temptedWrongWire: "cobalt",
    manualHint: "Cut RED (primary surge). Cobalt carries backup capacitor load.",
  },
  {
    voltage: "480V",
    pattern: "PULSING",
    correctWire: "cobalt",
    temptedWrongWire: "red",
    manualHint: "Cut COBALT (high-load bleed). Red triggers Halon/lock surge!",
  },
  {
    voltage: "480V",
    pattern: "STEADY",
    correctWire: "amber",
    temptedWrongWire: "cobalt",
    manualHint: "Cut AMBER (thermal decoupler). Cobalt stays latched under steady 480V.",
  },
];

export interface CipherRuleSpec {
  sector: CipherSector;
  title: string;
  formula: string;
  exampleIn: string;
  exampleOut: string;
}

export const CIPHER_RULES: CipherRuleSpec[] = [
  {
    sector: "A",
    title: "SECTOR A · SHIFT +1",
    formula: "Add +1 to each digit (9 wraps to 0), then press #",
    exampleIn: "4 7 9",
    exampleOut: "5 8 0 #",
  },
  {
    sector: "B",
    title: "SECTOR B · REVERSE",
    formula: "Reverse the 3 digits backward, then press #",
    exampleIn: "2 6 8",
    exampleOut: "8 6 2 #",
  },
  {
    sector: "C",
    title: "SECTOR C · LEAD +2",
    formula: "Add +2 to the FIRST digit only (wraps at 10), keep the other two, press #",
    exampleIn: "3 5 1",
    exampleOut: "5 5 1 #",
  },
];

interface FrenchPassphraseSpec {
  passphrase: string;
  phonetic: string;
  meaning: string;
  acceptedVariants: string[];
}

export const FRENCH_PASSPHRASES: FrenchPassphraseSpec[] = [
  {
    passphrase: "OUVRIR",
    phonetic: "oo-VREER",
    meaning: "OPEN",
    acceptedVariants: [
      "ouvrir",
      "ouvre",
      "oovreer",
      "oovrir",
      "over here",
      "over",
      "ovrir",
      "uvrir",
      "open",
    ],
  },
  {
    passphrase: "LUMIÈRE",
    phonetic: "loo-MYAIR",
    meaning: "LIGHT",
    acceptedVariants: [
      "lumière",
      "lumiere",
      "lumier",
      "loomier",
      "loomyair",
      "lumia",
      "premier",
      "light",
    ],
  },
  {
    passphrase: "LIBERTÉ",
    phonetic: "lee-bair-TAY",
    meaning: "FREEDOM",
    acceptedVariants: [
      "liberté",
      "liberte",
      "liberty",
      "leebertay",
      "liberta",
      "freedom",
    ],
  },
  {
    passphrase: "SÉCURITÉ",
    phonetic: "say-kyoo-ree-TAY",
    meaning: "SECURITY",
    acceptedVariants: [
      "sécurité",
      "securite",
      "security",
      "securita",
      "securitay",
      "safe",
    ],
  },
];

function pickRandom<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length) % items.length];
}

export function computeExpectedDoorCode(stampedDigits: string, sector: CipherSector): string {
  const digits = stampedDigits.split("").map((d) => Number.parseInt(d, 10));
  if (sector === "A") {
    return digits.map((d) => String((d + 1) % 10)).join("");
  }
  if (sector === "B") {
    return [...digits].reverse().join("");
  }
  return [String((digits[0] + 2) % 10), String(digits[1]), String(digits[2])].join("");
}

function generateStampedDigits(rng: () => number): string {
  const pool = [1, 2, 3, 4, 5, 6, 7, 8];
  const picked: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const idx = Math.floor(rng() * pool.length);
    picked.push(pool.splice(idx, 1)[0]);
  }
  return picked.join("");
}

function createSeededRng(seed?: string): () => number {
  if (!seed) return Math.random;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let state = hash >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function generateMission(
  scenarioId: ScenarioId = "meridian",
  options: { seed?: string; nowMs?: number } = {},
): ActiveMission {
  const scenario = SCENARIOS[scenarioId];
  const seedCode =
    options.seed?.toUpperCase() ||
    `${scenarioId.slice(0, 3).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
  const rng = createSeededRng(options.seed ? seedCode : undefined);

  const breakerRule = pickRandom(BREAKER_RULES, rng);
  const sector = pickRandom<CipherSector>(["A", "B", "C"], rng);
  const stampedDigits = generateStampedDigits(rng);
  const expectedCode = computeExpectedDoorCode(stampedDigits, sector);
  const french = pickRandom(FRENCH_PASSPHRASES, rng);

  const stage1: Stage1BreakerPuzzle = {
    voltage: breakerRule.voltage,
    pattern: breakerRule.pattern,
    wiresPresent: ["red", "cobalt", "amber"],
    temptedWrongWire: breakerRule.temptedWrongWire,
    correctWire: breakerRule.correctWire,
    solved: false,
    attempts: 0,
    bargeInSaved: false,
  };

  const stage2: Stage2DoorPuzzle = {
    stampedDigits,
    sector,
    expectedCode,
    solved: false,
    attempts: 0,
  };

  const stage3: Stage3AirlockPuzzle = {
    passphrase: french.passphrase,
    phonetic: french.phonetic,
    meaning: french.meaning,
    acceptedVariants: french.acceptedVariants,
    backupDtmf: "*9#",
    hijackJammed: false,
    solved: false,
    attempts: 0,
  };

  return {
    missionId: crypto.randomUUID(),
    seedCode,
    scenarioId,
    stage: "stage1_breaker",
    activeSpeaker: scenario.survivorId,
    activeLanguage: "en-US",
    startedAtMs: options.nowMs ?? Date.now(),
    endedAtMs: null,
    timeBudgetSec: DEFAULT_TIME_BUDGET_SEC,
    penaltySec: 0,
    panic: 68,
    mistakes: 0,
    bargeInSaves: 0,
    stage1,
    stage2,
    stage3,
    rank: null,
    remainingSecAtEnd: null,
  };
}

export function getRemainingSeconds(mission: ActiveMission, nowMs = Date.now()): number {
  if (mission.remainingSecAtEnd !== null) {
    return mission.remainingSecAtEnd;
  }
  const refMs = mission.endedAtMs ?? nowMs;
  const elapsedSec = Math.max(0, Math.floor((refMs - mission.startedAtMs) / 1000));
  return Math.max(0, mission.timeBudgetSec - mission.penaltySec - elapsedSec);
}

export function computeEscapeRank(
  remainingSec: number,
  mistakes: number,
  bargeInSaves: number,
): "S" | "A" | "B" {
  const score = remainingSec + bargeInSaves * 20 - mistakes * 35;
  if (score >= 120 && mistakes === 0) return "S";
  if (score >= 60) return "A";
  return "B";
}

export function normalizeWireColor(raw: string): WireColor | null {
  const lower = raw.trim().toLowerCase();
  if (/\b(cobalt|blue)\b/.test(lower)) return "cobalt";
  if (/\b(amber|yellow|orange|gold)\b/.test(lower)) return "amber";
  if (/\b(red|crimson)\b/.test(lower)) return "red";
  return null;
}

export function matchesFrenchPassphrase(
  spokenText: string,
  stage3: Stage3AirlockPuzzle,
): boolean {
  const normalized = spokenText
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return false;
  const canonical = stage3.passphrase
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (normalized.includes(canonical)) return true;
  return stage3.acceptedVariants.some((variant) => {
    const cleanVariant = variant
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return normalized.includes(cleanVariant);
  });
}

export function extractSpokenThreeDigitCode(spokenText: string): string | null {
  const wordToDigit: Record<string, string> = {
    zero: "0",
    oh: "0",
    o: "0",
    one: "1",
    two: "2",
    to: "2",
    too: "2",
    three: "3",
    four: "4",
    for: "4",
    five: "5",
    six: "6",
    seven: "7",
    eight: "8",
    ate: "8",
    nine: "9",
  };
  const directMatch = spokenText.replace(/[\s-]+/g, "").match(/(\d{3})/);
  if (directMatch) return directMatch[1];

  const tokens = spokenText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const digits: string[] = [];
  for (const token of tokens) {
    if (/^\d$/.test(token)) {
      digits.push(token);
    } else if (wordToDigit[token]) {
      digits.push(wordToDigit[token]);
    } else if (digits.length > 0 && digits.length < 3) {
      if (!["and", "then", "uh", "um", "dash"].includes(token)) {
        digits.length = 0;
      }
    }
    if (digits.length === 3) return digits.join("");
  }
  return null;
}

export function spellDigitsNaturally(code: string): string {
  const words: Record<string, string> = {
    "0": "zero",
    "1": "one",
    "2": "two",
    "3": "three",
    "4": "four",
    "5": "five",
    "6": "six",
    "7": "seven",
    "8": "eight",
    "9": "nine",
  };
  return code
    .split("")
    .map((d) => words[d] ?? d)
    .join(" - ");
}
