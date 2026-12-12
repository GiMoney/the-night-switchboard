import assert from "node:assert/strict";
import test from "node:test";
import {
  computeExpectedDoorCode,
  extractSpokenThreeDigitCode,
  generateMission,
  matchesOverrideCallsign,
  normalizeWireColor,
} from "../src/game/missionEngine.js";
import { DeadSignalStore } from "../src/storage/store.js";

test("missionEngine computes exact Sector A/B/C ciphers and English override callsign matches", () => {
  assert.equal(computeExpectedDoorCode("479", "A"), "580");
  assert.equal(computeExpectedDoorCode("268", "B"), "862");
  assert.equal(computeExpectedDoorCode("851", "C"), "051");

  assert.equal(normalizeWireColor("cut the blue wire"), "blue");
  assert.equal(normalizeWireColor("yellow conduit"), "yellow");
  assert.equal(normalizeWireColor("cut green"), "green");
  assert.equal(normalizeWireColor("red"), "red");

  assert.equal(extractSpokenThreeDigitCode("try five eight three"), "583");
  assert.equal(extractSpokenThreeDigitCode("code is 9-0-4"), "904");

  const mission = generateMission("meridian", { seed: "MER-1234" });
  assert.equal(matchesOverrideCallsign(mission.stage3.callsign, mission.stage3), true);
  assert.equal(matchesOverrideCallsign(mission.stage3.keyword, mission.stage3), true);
  assert.equal(matchesOverrideCallsign("banana", mission.stage3), false);
});

test("DeadSignalStore persists operator rescues, leaderboard, reconnect snapshots, and outbound limits", () => {
  const store = new DeadSignalStore(":memory:");
  try {
    const op = store.startFreshMission("operator_alpha", "metro", {
      seed: "MET-01",
      incrementCallCount: true,
    });
    assert.equal(op.callCount, 1);
    assert.equal(op.activeMission.scenarioId, "metro");
    assert.equal(op.activeMission.activeSpeaker, "devon");

    op.activeMission.bargeInSaves = 1;
    store.recordCompletedMission("operator_alpha", op.activeMission, true, "S", 148);

    const reloaded = store.getOperator("operator_alpha");
    assert.ok(reloaded);
    assert.equal(reloaded.rescuesCompleted, 1);
    assert.equal(reloaded.currentStreak, 1);
    assert.equal(reloaded.bestRemainingSec, 148);

    const lb = store.getLeaderboard(5);
    assert.equal(lb.length, 1);
    assert.equal(lb[0].rank, "S");
    assert.equal(lb[0].remainingSec, 148);

    store.saveSessionSnapshot({
      sessionId: "VX_TEST_1",
      callSid: "CA_TEST_1",
      callerKey: "operator_alpha",
      activeSpeaker: "vance",
      activeLanguage: "en-GB",
      scenarioId: "metro",
      updatedAt: new Date().toISOString(),
    });
    const snap = store.getSessionSnapshot("VX_TEST_1");
    assert.equal(snap?.activeSpeaker, "vance");
    assert.equal(snap?.activeLanguage, "en-GB");

    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550100", 2).allowed, false);
  } finally {
    store.close();
  }
});
