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

/**
 * Verified ElevenLabs voice IDs from Twilio's Conversation Relay voice configuration docs:
 * https://www.twilio.com/docs/voice/conversationrelay/voice-configuration
 * Suffix `-v4-0.35_0.8` selects ElevenLabs v4 (~100ms median latency + inline audio tags
 * like [whispering], [gasp], [sighs]) with expressive stability=0.35, similarity=0.8.
 */
const DEFAULT_ELEVENLABS_VOICES: Record<ExtensionId, string> = {
  "0": "21m00Tcm4TlvDq8ikWAM-v4-0.4_0.8", // Mabel — warm, brisk 1947 switchboard operator (en-US)
  "204": "UgBBYS2sOqTuMpoF3BR0-v4-0.35_0.8", // Eddie Vance — tense indebted nephew (en-US)
  "312": "a5n9pJUnAhX4fn7lx3uo-v4-0.35_0.8", // Clara Moreau — Parisian lounge singer (en-US / fr-FR)
  "409": "Fahco4VZzobUeiPqni1S-v4-0.45_0.8", // Dr. Julian Croft — suave British hotel physician (en-GB)
  "501": "9Ft9sm9dzvprPILZmLJl-v4-0.45_0.8", // Sgt. Roy Hale — gravelly crime-scene detective (en-AU)
};

const DEFAULT_ELEVENLABS_CLARA_FR = "a5n9pJUnAhX4fn7lx3uo-v4-0.35_0.8";

/** Verified Google TTS voice fallback preset if TTS_PROVIDER=Google. */
const DEFAULT_GOOGLE_VOICES: Record<ExtensionId, string> = {
  "0": "en-US-Chirp3-HD-Aoede",
  "204": "en-US-Journey-D",
  "312": "fr-FR-Chirp3-HD-Aoede",
  "409": "en-GB-Chirp3-HD-Charon",
  "501": "en-AU-Chirp3-HD-Fenrir",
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
