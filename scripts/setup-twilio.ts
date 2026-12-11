/**
 * Automated Twilio Voice + Conversation Relay + WebRTC provisioning script.
 *
 * Prerequisites in .env:
 *   - TWILIO_ACCOUNT_SID
 *   - TWILIO_AUTH_TOKEN
 *   - PUBLIC_BASE_URL (must be a public https:// URL, e.g. Render or ngrok)
 *
 * What this script automates via Twilio REST API:
 *   1. Creates a Standard API Key (TWILIO_API_KEY_SID + TWILIO_API_KEY_SECRET) if missing
 *   2. Creates or updates a TwiML App (TWILIO_TWIML_APP_SID) -> POST {PUBLIC_BASE_URL}/twiml
 *   3. Locates your Twilio phone number and wires its Voice Webhook -> POST {PUBLIC_BASE_URL}/twiml
 *   4. Creates a $20 Twilio Usage Trigger (if none exists) to protect your $25 hackathon credit
 *   5. Writes any newly provisioned SIDs / phone number back into .env
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import twilio from "twilio";

const ENV_PATH = path.resolve(process.cwd(), ".env");
dotenv.config({ path: ENV_PATH });

function upsertEnvValue(envPath: string, key: string, value: string): void {
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
  const regex = new RegExp(`^${key}=.*$`, "m");
  const line = `${key}=${value}`;
  const updated = regex.test(existing)
    ? existing.replace(regex, line)
    : `${existing.trimEnd()}\n${line}\n`;
  fs.writeFileSync(envPath, updated, "utf8");
}

async function main(): Promise<void> {
  const urlFlagIdx = process.argv.indexOf("--url");
  const cliUrl =
    urlFlagIdx >= 0 && process.argv[urlFlagIdx + 1]
      ? process.argv[urlFlagIdx + 1].trim().replace(/\/+$/, "")
      : "";

  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const publicBaseUrl =
    cliUrl || process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");

  if (cliUrl && cliUrl.startsWith("https://")) {
    upsertEnvValue(ENV_PATH, "PUBLIC_BASE_URL", cliUrl);
  }

  if (!accountSid || !authToken) {
    console.error(
      "Missing TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN in .env.\n" +
        "Copy both from https://console.twilio.com/ into .env and re-run `npm run setup:twilio`.",
    );
    process.exit(1);
  }

  if (!publicBaseUrl || !publicBaseUrl.startsWith("https://")) {
    console.error(
      `PUBLIC_BASE_URL must be a public https:// URL (currently "${publicBaseUrl || ""}").\n` +
        "Deploy to Render (1-click button in README.md) or run a tunnel, set PUBLIC_BASE_URL in .env, and re-run.",
    );
    process.exit(1);
  }

  const voiceWebhookUrl = `${publicBaseUrl}/twiml`;
  const client = twilio(accountSid, authToken);

  console.log(`\nConfiguring Twilio account ${accountSid.slice(0, 8)}... for ${voiceWebhookUrl}\n`);

  // 1. Standard API Key for browser WebRTC (Twilio Voice JS SDK)
  let apiKeySid = process.env.TWILIO_API_KEY_SID?.trim() || "";
  let apiKeySecret = process.env.TWILIO_API_KEY_SECRET?.trim() || "";
  if (!apiKeySid || !apiKeySecret) {
    const newKey = await client.newKeys.create({
      friendlyName: "The Night Switchboard WebRTC Key",
    });
    apiKeySid = newKey.sid;
    apiKeySecret = newKey.secret;
    upsertEnvValue(ENV_PATH, "TWILIO_API_KEY_SID", apiKeySid);
    upsertEnvValue(ENV_PATH, "TWILIO_API_KEY_SECRET", apiKeySecret);
    console.log(`✓ Created Twilio Standard API Key: ${apiKeySid} (saved to .env)`);
  } else {
    console.log(`✓ Reusing existing TWILIO_API_KEY_SID: ${apiKeySid}`);
  }

  // 2. TwiML App for WebRTC browser calling
  let twimlAppSid = process.env.TWILIO_TWIML_APP_SID?.trim() || "";
  if (!twimlAppSid) {
    const apps = await client.applications.list({
      friendlyName: "The Night Switchboard",
      limit: 5,
    });
    if (apps.length > 0) {
      twimlAppSid = apps[0].sid;
      await client.applications(twimlAppSid).update({
        voiceUrl: voiceWebhookUrl,
        voiceMethod: "POST",
      });
      console.log(`✓ Updated existing TwiML App ${twimlAppSid} -> ${voiceWebhookUrl}`);
    } else {
      const created = await client.applications.create({
        friendlyName: "The Night Switchboard",
        voiceUrl: voiceWebhookUrl,
        voiceMethod: "POST",
      });
      twimlAppSid = created.sid;
      console.log(`✓ Created TwiML App ${twimlAppSid} -> ${voiceWebhookUrl}`);
    }
    upsertEnvValue(ENV_PATH, "TWILIO_TWIML_APP_SID", twimlAppSid);
  } else {
    await client.applications(twimlAppSid).update({
      voiceUrl: voiceWebhookUrl,
      voiceMethod: "POST",
    });
    console.log(`✓ Updated TwiML App ${twimlAppSid} -> ${voiceWebhookUrl}`);
  }

  // 3. Configure purchased Twilio Phone Number (if one exists on the account)
  const targetPhone = process.env.TWILIO_PHONE_NUMBER?.trim() || "";
  const numbers = targetPhone
    ? await client.incomingPhoneNumbers.list({ phoneNumber: targetPhone, limit: 5 })
    : await client.incomingPhoneNumbers.list({ limit: 5 });

  if (numbers.length > 0) {
    const num = numbers[0];
    await client.incomingPhoneNumbers(num.sid).update({
      voiceUrl: voiceWebhookUrl,
      voiceMethod: "POST",
    });
    upsertEnvValue(ENV_PATH, "TWILIO_PHONE_NUMBER", num.phoneNumber);
    console.log(`✓ Wired Twilio phone number ${num.phoneNumber} -> ${voiceWebhookUrl}`);
  } else {
    console.log(
      "⚠ No purchased Twilio phone number found yet. WebRTC browser calling works immediately via your TwiML App, or buy a US/Canada number (first month free after upgrade) and re-run `npm run setup:twilio`.",
    );
  }

  // 4. Create a $20 credit-protection Usage Trigger if not already present
  try {
    const triggers = await client.usage.triggers.list({ limit: 20 });
    const hasGuard = triggers.some((t) =>
      (t.friendlyName || "").includes("Night Switchboard"),
    );
    if (!hasGuard) {
      await client.usage.triggers.create({
        friendlyName: "Night Switchboard $20 Hackathon Guard",
        usageCategory: "totalprice",
        triggerValue: "20",
        recurring: "monthly",
        callbackUrl: `${publicBaseUrl}/health`,
        callbackMethod: "GET",
      });
      console.log("✓ Created $20/mo Twilio Usage Trigger to protect your $25 promo credit");
    } else {
      console.log("✓ Existing $20 Twilio Usage Trigger already active");
    }
  } catch (err) {
    console.log(
      `⚠ Skipped Usage Trigger (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  console.log("\nDone! Final one-time Console check:");
  console.log(
    "  → Enable the Predictive & Generative AI/ML Features Addendum in Twilio Console:",
  );
  console.log(
    "    Communications → Voice → Settings → Privacy & Security (required for Conversation Relay).",
  );
  console.log(
    "  → Copy your .env values into Render's Environment tab (with TWILIO_VALIDATE_SIGNATURE=true) if deploying.\n",
  );
}

main().catch((err) => {
  console.error("Twilio setup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
