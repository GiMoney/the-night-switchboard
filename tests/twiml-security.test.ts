import assert from "node:assert/strict";
import test from "node:test";
import twilio from "twilio";
import { loadConfig, resolveEffectiveLlmProvider } from "../src/config.js";
import { createLlmAdapter } from "../src/llm/factory.js";
import { SwitchboardStore } from "../src/storage/store.js";
import { validateOutboundDestination, validateTwilioWebSocketUpgrade } from "../src/twilio/security.js";
import { buildConnectActionTwiml, buildConversationRelayTwiml } from "../src/twilio/twiml.js";

test("buildConversationRelayTwiml emits 2026 GA attributes, 4 pre-declared languages, and returning-caller memory", () => {
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://switchboard.example.com",
    TTS_PROVIDER: "ElevenLabs",
  });
  const store = new SwitchboardStore(":memory:");
  try {
    const callerKey = "+14155550199";
    store.getOrCreateCase(callerKey, true);
    store.unlockClue(callerKey, "call_log_409_to_501", "0");
    const caseState = store.getOrCreateCase(callerKey, false);

    const xml = buildConversationRelayTwiml({
      config,
      callerKey,
      caseState,
      entryMode: "inbound",
    });

    assert.match(xml, /<Connect action="https:\/\/switchboard\.example\.com\/connect-action">/);
    assert.match(xml, /url="wss:\/\/switchboard\.example\.com\/ws\/conversation-relay"/);
    assert.match(xml, /dtmfDetection="true"/);
    assert.match(xml, /turnDetection="true"/);
    assert.match(xml, /applicationReconnect="true"/);
    assert.match(xml, /echoPromptFiltering="true"/);
    assert.match(xml, /ignoreBackchannel="true"/);
    assert.match(xml, /transcriptionLanguage="multi"/);
    assert.match(xml, /events="config-updated speaker-events"/);
    assert.match(xml, /welcome-back|welcome back/i);
    assert.match(xml, /1 clue pinned/);

    // All 4 languages pre-declared so dynamic config switching never hits error 64106.
    assert.match(xml, /<Language[^>]+code="en-US"/);
    assert.match(xml, /<Language[^>]+code="en-GB"/);
    assert.match(xml, /<Language[^>]+code="en-AU"/);
    assert.match(xml, /<Language[^>]+code="fr-FR"/);
    assert.match(xml, /<Parameter name="callerKey" value="\+14155550199"/);
  } finally {
    store.close();
  }
});

test("buildConnectActionTwiml uses custom farewell from HandoffData", () => {
  const xml = buildConnectActionTwiml(
    JSON.stringify({ farewell: "Case closed for tonight, Detective." }),
  );
  assert.match(xml, /Case closed for tonight, Detective\./);
  assert.match(xml, /<Hangup\/>/);
});

test("validateTwilioWebSocketUpgrade enforces X-Twilio-Signature when enabled", () => {
  const authToken = "test_auth_token_123456";
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://switchboard.example.com",
    TWILIO_AUTH_TOKEN: authToken,
    TWILIO_VALIDATE_SIGNATURE: "true",
    ALLOW_LOCAL_SIMULATOR: "false",
  });

  const unsigned = validateTwilioWebSocketUpgrade(
    { url: "/ws/conversation-relay", headers: {} } as never,
    config,
  );
  assert.equal(unsigned.allowed, false);

  const simBlocked = validateTwilioWebSocketUpgrade(
    { url: "/ws/conversation-relay?simulator=1", headers: {} } as never,
    config,
  );
  assert.equal(simBlocked.allowed, false);

  const expectedSig = twilio.getExpectedTwilioSignature(
    authToken,
    "wss://switchboard.example.com/ws/conversation-relay",
    {},
  );
  const signed = validateTwilioWebSocketUpgrade(
    {
      url: "/ws/conversation-relay",
      headers: { "x-twilio-signature": expectedSig },
    } as never,
    config,
  );
  assert.equal(signed.allowed, true);
  assert.equal(signed.isSimulator, false);
});

test("validateOutboundDestination enforces E.164 and allowed country prefixes", () => {
  const config = loadConfig({ OUTBOUND_ALLOWED_PREFIXES: "+1" });

  const ok = validateOutboundDestination("+1 (415) 555-0199", config);
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, "+14155550199");

  const nonUs = validateOutboundDestination("+447911123456", config);
  assert.equal(nonUs.valid, false);

  const malformed = validateOutboundDestination("415-555-0199", config);
  assert.equal(malformed.valid, false);
});

test("free LLM provider config supports Groq, Gemini 3.5 Flash-Lite default, and custom OPENAI_BASE_URL", () => {
  const groqCfg = loadConfig({ GROQ_API_KEY: "gsk_test_key" });
  assert.equal(resolveEffectiveLlmProvider(groqCfg), "groq");
  const groqAdapter = createLlmAdapter(groqCfg);
  assert.equal(groqAdapter.providerName, "groq");
  assert.equal(groqAdapter.modelName, "qwen/qwen3.8-27b");

  const geminiCfg = loadConfig({ GEMINI_API_KEY: "AIza_test_key" });
  assert.equal(resolveEffectiveLlmProvider(geminiCfg), "gemini");
  assert.equal(geminiCfg.geminiModel, "gemini-3.5-flash-lite");

  const ghModelsCfg = loadConfig({
    OPENAI_API_KEY: "ghp_test_token",
    OPENAI_BASE_URL: "https://models.github.ai/inference",
    OPENAI_MODEL: "openai/gpt-4.1-mini",
  });
  assert.equal(resolveEffectiveLlmProvider(ghModelsCfg), "openai");
  const ghAdapter = createLlmAdapter(ghModelsCfg);
  assert.equal(ghAdapter.modelName, "openai/gpt-4.1-mini");

  const renderCfg = loadConfig({
    RENDER_EXTERNAL_URL: "https://the-night-switchboard-xyz.onrender.com/",
  });
  assert.equal(renderCfg.publicBaseUrl, "https://the-night-switchboard-xyz.onrender.com");
});
