import assert from "node:assert/strict";
import test from "node:test";
import twilio from "twilio";
import { loadConfig } from "../src/config.js";
import { generateMission } from "../src/game/missionEngine.js";
import {
  formatTextForTranscript,
  sanitizeSpokenText,
  StreamingTokenSanitizer,
} from "../src/llm/tokenSanitizer.js";
import {
  validateOutboundDestination,
  validateTwilioHttpRequest,
} from "../src/twilio/security.js";
import { buildConversationRelayTwiml } from "../src/twilio/twiml.js";
import type { OperatorState } from "../src/types/game.js";

test("buildConversationRelayTwiml renders 2026 GA attributes and pre-declared en-US/en-GB languages", () => {
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://dead-signal.example.com",
    TTS_PROVIDER: "ElevenLabs",
  });
  const mission = generateMission("meridian", { seed: "TEST-01" });
  const operator: OperatorState = {
    callerKey: "+14155550199",
    displayLabel: "Operator ••••0199",
    callCount: 1,
    rescuesCompleted: 0,
    currentStreak: 0,
    bestRemainingSec: 0,
    activeMission: mission,
    transcript: [],
    history: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const xml = buildConversationRelayTwiml({
    config,
    callerKey: operator.callerKey,
    operator,
    mission,
    entryMode: "webrtc",
  });

  assert.match(xml, /<Connect action="https:\/\/dead-signal\.example\.com\/connect-action">/);
  assert.match(xml, /url="wss:\/\/dead-signal\.example\.com\/ws\/conversation-relay"/);
  assert.match(xml, /ttsProvider="ElevenLabs"/);
  assert.match(xml, /dmWfLQZJq7wNPv9WmtiM-v4/);
  assert.match(xml, /goT3UYdM9bhm0n2lmKQx-v4/);
  assert.match(xml, /speechModel="nova-3-general"/);
  assert.match(xml, /transcriptionLanguage="en-US"/);
  assert.match(xml, /interruptSensitivity="medium"/);
  assert.match(xml, /applicationReconnect="true"/);
  assert.match(xml, /events="config-updated speaker-events"/);
  assert.match(xml, /<Language[^>]*code="en-US"/);
  assert.match(xml, /<Language[^>]*code="en-GB"/);
  assert.match(xml, /<Parameter name="scenarioId" value="meridian"/);
});

test("validateTwilioHttpRequest verifies valid X-Twilio-Signature and rejects forged headers", () => {
  const authToken = "dead_signal_test_token_999";
  const config = loadConfig({
    PUBLIC_BASE_URL: "https://dead-signal.example.com",
    TWILIO_AUTH_TOKEN: authToken,
    VALIDATE_TWILIO_SIGNATURE: "true",
  });

  const url = "https://dead-signal.example.com/twiml";
  const body = { From: "client:operator_web", scenarioId: "meridian" };
  const validSig = twilio.getExpectedTwilioSignature(authToken, url, body);

  const mockReq = (sig?: string) =>
    ({
      method: "POST",
      originalUrl: "/twiml",
      protocol: "https",
      body,
      header: (name: string) => {
        const lower = name.toLowerCase();
        if (lower === "x-twilio-signature") return sig;
        if (lower === "host") return "dead-signal.example.com";
        if (lower === "x-forwarded-proto") return "https";
        return undefined;
      },
    }) as unknown as Parameters<typeof validateTwilioHttpRequest>[0];

  assert.equal(validateTwilioHttpRequest(mockReq(validSig), config), true);
  assert.equal(validateTwilioHttpRequest(mockReq("forged_signature"), config), false);
  assert.equal(validateTwilioHttpRequest(mockReq(undefined), config), false);
});

test("validateOutboundDestination enforces E.164 and configured country prefixes", () => {
  const config = loadConfig({ OUTBOUND_ALLOWED_PREFIXES: "+1" });
  assert.equal(validateOutboundDestination("+1 (415) 555-0199", config).valid, true);
  assert.equal(validateOutboundDestination("+442079460192", config).valid, false);
  assert.equal(validateOutboundDestination("4155550199", config).valid, false);
});

test("StreamingTokenSanitizer strips think/XML/markdown while preserving ElevenLabs v4 cues", () => {
  const s = new StreamingTokenSanitizer();
  const chunks = [
    "<thi",
    "nk>hidden reasoning</th",
    "ink>[panting] **Cut** ",
    "the <break time='1s'/>cobalt ",
    "wire! [whispering] Hurry [fake tag]</think>",
  ];
  const streamed = chunks.map((c) => s.push(c)).join("") + s.flush();
  assert.equal(
    streamed.replace(/\s+/g, " ").trim(),
    "[panting] Cut the cobalt wire! [whispering] Hurry",
  );
  assert.equal(
    sanitizeSpokenText("[slow, low voice] Impressive, Operator.</think>"),
    "[slow, low voice] Impressive, Operator.",
  );
});

test("StreamingTokenSanitizer carries vocal delivery tags across every sentence without trailing tags", () => {
  const s = new StreamingTokenSanitizer({ defaultDeliveryTag: "frantic, breathless" });
  const chunks = [
    "[gasp] Whoa—hand off! ",
    "Wait... hold on. ",
    "Meter says 240 volts, pulsing! ",
    "Dr. Vance is listening. ",
    "[whispering] Cut cobalt now! ",
    "Hurry up!",
  ];
  const streamed = (chunks.map((c) => s.push(c)).join("") + s.flush())
    .replace(/\s+/g, " ")
    .trim();

  assert.equal(
    streamed,
    "[gasp] [frantic, breathless] Whoa—hand off! [frantic, breathless] Wait... hold on. [frantic, breathless] Meter says 240 volts, pulsing! [frantic, breathless] Dr. Vance is listening. [whispering] Cut cobalt now! [whispering] Hurry up!",
  );

  // Subtitles displayed in the UI stay clean while preserving one-shot [gasp].
  assert.equal(
    formatTextForTranscript(streamed),
    "[gasp] Whoa—hand off! Wait... hold on. Meter says 240 volts, pulsing! Dr. Vance is listening. Cut cobalt now! Hurry up!",
  );
});
