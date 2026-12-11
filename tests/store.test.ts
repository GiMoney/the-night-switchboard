import assert from "node:assert/strict";
import test from "node:test";
import { SwitchboardStore } from "../src/storage/store.js";

test("SwitchboardStore persists cross-call memory, clues, contradictions, and interrupt truncation", () => {
  const store = new SwitchboardStore(":memory:");
  try {
    const first = store.getOrCreateCase("+14155550100", true);
    assert.equal(first.callCount, 1);
    assert.equal(first.displayLabel, "Caller ••••0100");

    const second = store.getOrCreateCase("+14155550100", true);
    assert.equal(second.callCount, 2);

    const c1 = store.unlockClue("+14155550100", "call_log_409_to_501", "0");
    assert.equal(c1.newlyUnlocked, true);
    const dup = store.unlockClue("+14155550100", "call_log_409_to_501", "0");
    assert.equal(dup.newlyUnlocked, false);
    assert.equal(dup.state.clues.length, 1);

    const beforeNerve = dup.state.characterMemory["409"].nervousness;
    const contra = store.recordContradiction(
      "+14155550100",
      "409",
      "Claimed Arthur rang 409",
      "call_log_409_to_501",
    );
    assert.equal(contra.newlyExposed, true);
    assert.ok(contra.state.characterMemory["409"].nervousness > beforeNerve);

    store.appendTurn("+14155550100", {
      role: "assistant",
      content: "I remained in room four oh nine all evening without stepping outside.",
      extension: "409",
      characterName: "Dr. Julian Croft",
      timestamp: new Date().toISOString(),
    });
    const truncated = store.replaceLastAssistantTurnOnInterrupt(
      "+14155550100",
      "409",
      "I remained in room four",
    );
    const lastTurn = truncated.transcript[truncated.transcript.length - 1];
    assert.equal(lastTurn.interrupted, true);
    assert.match(lastTurn.content, /^I remained in room four \[interrupted by caller\]$/);

    // Reconnect snapshot persistence
    store.saveSessionSnapshot({
      sessionId: "VX_TEST_1",
      callSid: "CA_TEST_1",
      callerKey: "+14155550100",
      activeExtension: "409",
      activeLanguage: "en-GB",
      updatedAt: new Date().toISOString(),
    });
    const snap = store.getSessionSnapshot("VX_TEST_1");
    assert.equal(snap?.activeExtension, "409");
    assert.equal(snap?.activeLanguage, "en-GB");

    // Outbound rate-limit enforcement
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, false);

    // Clean case reset
    const reset = store.resetCase("+14155550100");
    assert.equal(reset.clues.length, 0);
    assert.equal(reset.contradictions.length, 0);
  } finally {
    store.close();
  }
});
