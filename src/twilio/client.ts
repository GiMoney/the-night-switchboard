import twilio from "twilio";
import type { AppConfig } from "../config.js";

export interface TwilioCapabilities {
  pstnConfigured: boolean;
  webrtcConfigured: boolean;
  smsEnabled: boolean;
  phoneNumber: string | null;
}

export function getTwilioCapabilities(config: AppConfig): TwilioCapabilities {
  const pstnConfigured = Boolean(
    config.twilioAccountSid && config.twilioAuthToken && config.twilioPhoneNumber,
  );
  const webrtcConfigured = Boolean(
    config.twilioAccountSid &&
      config.twilioApiKeySid &&
      config.twilioApiKeySecret &&
      config.twilioTwimlAppSid,
  );
  return {
    pstnConfigured,
    webrtcConfigured,
    smsEnabled: pstnConfigured && config.enableSmsDossier,
    phoneNumber: config.twilioPhoneNumber || null,
  };
}

/**
 * Issues a short-lived Twilio Access Token with a VoiceGrant so the browser's
 * Twilio Voice JS SDK can connect directly into the exact same TwiML App and
 * Conversation Relay pipeline over WebRTC.
 */
export function createVoiceAccessToken(
  identity: string,
  config: AppConfig,
): { token: string; identity: string; expiresInSeconds: number } {
  if (
    !config.twilioAccountSid ||
    !config.twilioApiKeySid ||
    !config.twilioApiKeySecret ||
    !config.twilioTwimlAppSid
  ) {
    throw new Error(
      "WebRTC Voice SDK requires TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID.",
    );
  }

  const safeIdentity = identity.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "detective_web";
  const ttlSeconds = 3600;

  const AccessToken = twilio.jwt.AccessToken;
  const VoiceGrant = AccessToken.VoiceGrant;

  const voiceGrant = new VoiceGrant({
    outgoingApplicationSid: config.twilioTwimlAppSid,
    incomingAllow: false,
  });

  const token = new AccessToken(
    config.twilioAccountSid,
    config.twilioApiKeySid,
    config.twilioApiKeySecret,
    { identity: safeIdentity, ttl: ttlSeconds },
  );
  token.addGrant(voiceGrant);

  return {
    token: token.toJwt(),
    identity: safeIdentity,
    expiresInSeconds: ttlSeconds,
  };
}

export async function triggerOutboundInformantCall(
  toE164: string,
  clueHint: string,
  config: AppConfig,
): Promise<{ callSid: string; status: string }> {
  if (!config.twilioAccountSid || !config.twilioAuthToken || !config.twilioPhoneNumber) {
    throw new Error(
      "Outbound calls require TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER.",
    );
  }

  const client = twilio(config.twilioAccountSid, config.twilioAuthToken);
  const twimlUrl = new URL("/twiml", config.publicBaseUrl);
  twimlUrl.searchParams.set("entryMode", "outbound-tip");
  twimlUrl.searchParams.set("callerKey", toE164);
  if (clueHint) {
    twimlUrl.searchParams.set("clueHint", clueHint.slice(0, 200));
  }

  const call = await client.calls.create({
    to: toE164,
    from: config.twilioPhoneNumber,
    url: twimlUrl.toString(),
    method: "POST",
    timeout: 25,
    timeLimit: config.maxCallDurationSeconds,
  });

  return {
    callSid: call.sid,
    status: call.status,
  };
}

export async function sendCaseDossierSms(
  toE164: string,
  body: string,
  config: AppConfig,
): Promise<{ messageSid: string }> {
  if (!config.enableSmsDossier) {
    throw new Error("SMS dossier delivery is disabled (ENABLE_SMS_DOSSIER=false).");
  }
  if (!config.twilioAccountSid || !config.twilioAuthToken || !config.twilioPhoneNumber) {
    throw new Error(
      "SMS requires TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER.",
    );
  }

  const client = twilio(config.twilioAccountSid, config.twilioAuthToken);
  const msg = await client.messages.create({
    to: toE164,
    from: config.twilioPhoneNumber,
    body: body.slice(0, 1500),
  });
  return { messageSid: msg.sid };
}
