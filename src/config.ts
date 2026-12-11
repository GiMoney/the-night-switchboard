import dotenv from "dotenv";
import path from "node:path";
import type { ExtensionId, TtsProviderName } from "./types/game.js";

dotenv.config();

export type LlmProviderMode = "auto" | "anthropic" | "openai" | "groq" | "gemini" | "mock";

export interface VoiceConfigMap {
  provider: TtsProviderName;
  byExtension: Record<ExtensionId, string>;
  claraFrench: string;
}

export interface AppConfig {
  port: number;
  publicBaseUrl: string;
  databasePath: string;
  llmProvider: LlmProviderMode;
  anthropicApiKey: string;
  anthropicModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  groqApiKey: string;
  groqModel: string;
  geminiApiKey: string;
  geminiModel: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioPhoneNumber: string;
  twilioApiKeySid: string;
  twilioApiKeySecret: string;
  twilioTwimlAppSid: string;
  voices: VoiceConfigMap;
  validateTwilioSignature: boolean;
  allowLocalSimulator: boolean;
  outboundDemoPin: string;
  maxOutboundPerNumberPerDay: number;
  outboundAllowedPrefixes: string[];
  maxCallDurationSeconds: number;
  enableSmsDossier: boolean;
}

export interface VoiceCastMetadata {
  voiceLabel: string;
  vibe: string;
  previewUrl: string;
}

/**
 * Curated AAA video-game character voices from Twilio's official Conversation Relay
 * ElevenLabs Voice Library (all `isHighQuality: true`, verified in Twilio's `elevenlabs`
 * catalog with studio preview MP3s).
 *
 * ElevenLabs v4 format: `VOICE_ID-v4-STABILITY_SIMILARITY`
 * Stability 0.45–0.52 + Similarity 0.85 keeps vocal delivery rich, human, and emotionally
 * responsive to inline audio tags ([whispering], [sighs], [chuckles], [gasp], [clears throat])
 * without the pitch instability seen below 0.40.
 */
const DEFAULT_ELEVENLABS_VOICES: Record<ExtensionId, string> = {
  "0": "dmWfLQZJq7wNPv9WmtiM-v4-0.5_0.85", // Emma — Wry, Gritty Hero (1947 sharp-tongued warm operator)
  "204": "vBKc2FfBKJfcZNyEt1n6-v4-0.45_0.85", // Finn — Lively, natural young American male (indebted nephew)
  "312": "O31r762Gb3WFygrEOGh0-v4-0.48_0.85", // Victoire — Young, captivating Parisian female (en-US + fr-FR)
  "409": "goT3UYdM9bhm0n2lmKQx-v4-0.52_0.85", // Edward — Deep, dark, seductive British villain (Dr. Croft)
  "501": "HIGUfNOdjuWQwwapnTRW-v4-0.52_0.85", // Chuck Miller — Deep, raspy, weathered American gravel (Sgt. Hale)
};

const DEFAULT_ELEVENLABS_CLARA_FR = "O31r762Gb3WFygrEOGh0-v4-0.48_0.85";

export const VOICE_CAST_METADATA: Record<ExtensionId, VoiceCastMetadata> = {
  "0": {
    voiceLabel: "Emma · Wry & Warm (US)",
    vibe: "Dry humor, grounded warmth, quick 1940s switchboard cadence",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/workspace/f97cd766753c4b298a5d1e90b97f31ce/voices/dmWfLQZJq7wNPv9WmtiM/P7mHhOpkUDHNgzd8RgzE.mp3",
  },
  "204": {
    voiceLabel: "Finn · Young & Natural (US)",
    vibe: "Fast-talking, edgy young American guy under pressure",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/workspace/1da06ea679a54975ad96a2221fe6530d/voices/vBKc2FfBKJfcZNyEt1n6/o4o4mqfdaIsxzmOipiS9.mp3",
  },
  "312": {
    voiceLabel: "Victoire · Parisian Female (EN/FR)",
    vibe: "Velvety, captivating young Parisian singer — native French & English",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/UMAtc72ZCsR2xF9pysvKgXPfjYE3/voices/O31r762Gb3WFygrEOGh0/x79aDNW4Q3qgJKq1svTL.mp3",
  },
  "409": {
    voiceLabel: "Edward · Dark British Villain (UK)",
    vibe: "Deep, velvety, aristocratic British composure with sinister edge",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/5pJrHdqy3wdQOM1KGVsiuf2OJQ12/voices/goT3UYdM9bhm0n2lmKQx/8e1e53b7-9320-4bab-acf2-86d7e77d1b8b.mp3",
  },
  "501": {
    voiceLabel: "Chuck · Gravelly Noir Detective (US)",
    vibe: "Deep, raspy, weathered American grit — classic homicide sergeant",
    previewUrl:
      "https://storage.googleapis.com/eleven-public-prod/database/user/QLeoIFNQuWZCsHPkmGfqE1ZH3NA2/voices/HIGUfNOdjuWQwwapnTRW/KmCIshV3FvIyhIDQPsUp.mp3",
  },
};

/** Verified Google TTS voice fallback preset if TTS_PROVIDER=Google. */
const DEFAULT_GOOGLE_VOICES: Record<ExtensionId, string> = {
  "0": "en-US-Chirp3-HD-Aoede",
  "204": "en-US-Journey-D",
  "312": "fr-FR-Chirp3-HD-Aoede",
  "409": "en-GB-Chirp3-HD-Charon",
  "501": "en-US-Chirp3-HD-Fenrir",
};

const DEFAULT_GOOGLE_CLARA_FR = "fr-FR-Chirp3-HD-Aoede";

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseIntOr(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = parseIntOr(env.PORT, 3000);
  const publicBaseUrl = normalizeBaseUrl(
    env.PUBLIC_BASE_URL?.trim() ||
      env.RENDER_EXTERNAL_URL?.trim() ||
      `http://localhost:${port}`,
  );

  const ttsProvider: TtsProviderName =
    env.TTS_PROVIDER?.trim().toLowerCase() === "google" ? "Google" : "ElevenLabs";

  const defaults =
    ttsProvider === "Google" ? DEFAULT_GOOGLE_VOICES : DEFAULT_ELEVENLABS_VOICES;
  const defaultClaraFr =
    ttsProvider === "Google" ? DEFAULT_GOOGLE_CLARA_FR : DEFAULT_ELEVENLABS_CLARA_FR;

  const llmRaw = (env.LLM_PROVIDER?.trim().toLowerCase() || "auto") as LlmProviderMode;
  const llmProvider: LlmProviderMode = [
    "auto",
    "anthropic",
    "openai",
    "groq",
    "gemini",
    "mock",
  ].includes(llmRaw)
    ? llmRaw
    : "auto";

  const allowedPrefixes = (env.OUTBOUND_ALLOWED_PREFIXES || "+1")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    port,
    publicBaseUrl,
    databasePath: path.resolve(env.DATABASE_PATH?.trim() || "./data/switchboard.db"),
    llmProvider,
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || "",
    anthropicModel: env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-4-20250514",
    openaiApiKey: env.OPENAI_API_KEY?.trim() || "",
    openaiBaseUrl: env.OPENAI_BASE_URL?.trim() || "",
    openaiModel: env.OPENAI_MODEL?.trim() || "gpt-4o-mini",
    groqApiKey: env.GROQ_API_KEY?.trim() || "",
    groqModel: env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b",
    geminiApiKey: env.GEMINI_API_KEY?.trim() || "",
    geminiModel: env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    twilioAccountSid: env.TWILIO_ACCOUNT_SID?.trim() || "",
    twilioAuthToken: env.TWILIO_AUTH_TOKEN?.trim() || "",
    twilioPhoneNumber: env.TWILIO_PHONE_NUMBER?.trim() || "",
    twilioApiKeySid: env.TWILIO_API_KEY_SID?.trim() || "",
    twilioApiKeySecret: env.TWILIO_API_KEY_SECRET?.trim() || "",
    twilioTwimlAppSid: env.TWILIO_TWIML_APP_SID?.trim() || "",
    voices: {
      provider: ttsProvider,
      byExtension: {
        "0": env.VOICE_OPERATOR?.trim() || defaults["0"],
        "204": env.VOICE_EDDIE?.trim() || defaults["204"],
        "312": env.VOICE_CLARA_EN?.trim() || defaults["312"],
        "409": env.VOICE_CROFT?.trim() || defaults["409"],
        "501": env.VOICE_HALE?.trim() || defaults["501"],
      },
      claraFrench: env.VOICE_CLARA_FR?.trim() || defaultClaraFr,
    },
    validateTwilioSignature: parseBool(env.TWILIO_VALIDATE_SIGNATURE, false),
    allowLocalSimulator: parseBool(env.ALLOW_LOCAL_SIMULATOR, true),
    outboundDemoPin: env.OUTBOUND_DEMO_PIN?.trim() || "",
    maxOutboundPerNumberPerDay: parseIntOr(env.MAX_OUTBOUND_PER_NUMBER_PER_DAY, 3),
    outboundAllowedPrefixes: allowedPrefixes.length > 0 ? allowedPrefixes : ["+1"],
    maxCallDurationSeconds: parseIntOr(env.MAX_CALL_DURATION_SECONDS, 900),
    enableSmsDossier: parseBool(env.ENABLE_SMS_DOSSIER, false),
  };
}

export function resolveEffectiveLlmProvider(
  config: AppConfig,
): Exclude<LlmProviderMode, "auto"> {
  if (config.llmProvider !== "auto") return config.llmProvider;
  if (config.anthropicApiKey) return "anthropic";
  if (config.groqApiKey) return "groq";
  if (config.geminiApiKey) return "gemini";
  if (config.openaiApiKey) return "openai";
  return "mock";
}

export function toWebSocketUrl(baseUrl: string, pathname: string): string {
  const url = new URL(pathname, baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}
