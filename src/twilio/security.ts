import type { IncomingMessage } from "node:http";
import type { Request } from "express";
import twilio from "twilio";
import type { AppConfig } from "../config.js";
import { toWebSocketUrl } from "../config.js";

/**
 * Validates Twilio's X-Twilio-Signature header on HTTP webhooks (/twiml, /connect-action).
 * Reconstructs the public URL from PUBLIC_BASE_URL (or proxy headers) so reverse proxies
 * like ngrok, Render, and Fly.io validate accurately.
 */
export function validateTwilioHttpRequest(req: Request, config: AppConfig): boolean {
  if (!config.validateTwilioSignature) return true;
  if (!config.twilioAuthToken) return false;

  const signature = req.header("x-twilio-signature");
  if (!signature) return false;

  const params =
    req.method.toUpperCase() === "POST" && req.body && typeof req.body === "object"
      ? (req.body as Record<string, string>)
      : {};

  const candidateUrls = buildHttpCandidateUrls(req, config);
  return candidateUrls.some((url) =>
    twilio.validateRequest(config.twilioAuthToken, signature, url, params),
  );
}

/**
 * Validates Twilio's X-Twilio-Signature header on the initial Conversation Relay
 * WebSocket handshake request.
 * Ref: https://www.twilio.com/docs/voice/conversationrelay/onboarding#websocket-security-with-signature-validation
 */
export function validateTwilioWebSocketUpgrade(
  req: IncomingMessage,
  config: AppConfig,
): { allowed: boolean; isSimulator: boolean; reason?: string } {
  const reqUrl = new URL(req.url || "/ws/conversation-relay", config.publicBaseUrl);
  const isSimulator = reqUrl.searchParams.get("simulator") === "1";

  if (isSimulator) {
    if (config.allowLocalSimulator) {
      return { allowed: true, isSimulator: true };
    }
    return {
      allowed: false,
      isSimulator: true,
      reason: "Local WebSocket simulator is disabled (ALLOW_LOCAL_SIMULATOR=false).",
    };
  }

  if (!config.validateTwilioSignature) {
    return { allowed: true, isSimulator: false };
  }

  if (!config.twilioAuthToken) {
    return {
      allowed: false,
      isSimulator: false,
      reason: "TWILIO_AUTH_TOKEN is required when TWILIO_VALIDATE_SIGNATURE=true.",
    };
  }

  const signatureHeader = req.headers["x-twilio-signature"];
  const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!signature) {
    return {
      allowed: false,
      isSimulator: false,
      reason: "Missing X-Twilio-Signature header on WebSocket upgrade.",
    };
  }

  const wsUrl = toWebSocketUrl(config.publicBaseUrl, req.url || "/ws/conversation-relay");
  const httpsUrl = new URL(req.url || "/ws/conversation-relay", config.publicBaseUrl).toString();

  const valid =
    twilio.validateRequest(config.twilioAuthToken, signature, wsUrl, {}) ||
    twilio.validateRequest(config.twilioAuthToken, signature, httpsUrl, {});

  if (!valid) {
    return {
      allowed: false,
      isSimulator: false,
      reason: "Invalid X-Twilio-Signature on WebSocket upgrade.",
    };
  }

  return { allowed: true, isSimulator: false };
}

function buildHttpCandidateUrls(req: Request, config: AppConfig): string[] {
  const candidates = new Set<string>();
  candidates.add(new URL(req.originalUrl, config.publicBaseUrl).toString());

  const proto = req.header("x-forwarded-proto") || req.protocol;
  const host = req.header("x-forwarded-host") || req.header("host");
  if (host) {
    candidates.add(`${proto}://${host}${req.originalUrl}`);
  }
  return [...candidates];
}

/**
 * Anti-fraud guard for outbound calls: enforces strict E.164 format and restricts
 * destinations to configured country prefixes (default +1 US/Canada) so a public
 * hackathon demo cannot be abused to dial premium international numbers.
 */
export function validateOutboundDestination(
  rawPhone: string,
  config: AppConfig,
): { valid: boolean; normalized?: string; error?: string } {
  const cleaned = rawPhone.replace(/[\s\-().]/g, "");
  if (!/^\+\d{10,15}$/.test(cleaned)) {
    return {
      valid: false,
      error: "Phone number must be in E.164 format (for example +14155550199).",
    };
  }

  const matchesPrefix = config.outboundAllowedPrefixes.some((prefix) =>
    cleaned.startsWith(prefix),
  );
  if (!matchesPrefix) {
    return {
      valid: false,
      error: `Destination must start with one of the allowed prefixes: ${config.outboundAllowedPrefixes.join(", ")}.`,
    };
  }

  return { valid: true, normalized: cleaned };
}
