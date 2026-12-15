import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { WebSocket } from "ws";
import { loadConfig } from "../src/config.js";
import { MockLlmAdapter } from "../src/llm/mock.js";
import { createDeadSignalServer } from "../src/server.js";
import { DeadSignalStore } from "../src/storage/store.js";

function openWs(url: string): Promise<{ ws: WebSocket; received: Record<string, unknown>[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const received: Record<string, unknown>[] = [];
    ws.on("message", (data) => {
      try {
        received.push(JSON.parse(data.toString()) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });
    ws.once("open", () => resolve({ ws, received }));
    ws.once("error", reject);
  });
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3000,
  label = "condition",
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

test("Full DEAD SIGNAL escape run: barge-in save -> wire cut -> DTMF blast door -> Vance hijack -> IRIS voiceprint -> escape", async () => {
  const store = new DeadSignalStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const server = createDeadSignalServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    // 0. Verify all 6 synthesized WAV audio endpoints return valid RIFF/WAVE headers
    for (const sfx of [
      "incoming-ring",
      "power-up",
      "spark-error",
      "blast-door",
      "hijack-static",
      "airlock-open",
    ]) {
      const res = await fetch(`${baseUrl}/audio/${sfx}.wav`);
      assert.equal(res.status, 200, `SFX ${sfx} should return 200`);
      const buf = Buffer.from(await res.arrayBuffer());
      assert.equal(buf.subarray(0, 4).toString("ascii"), "RIFF");
      assert.equal(buf.subarray(8, 12).toString("ascii"), "WAVE");
    }

    // 1. Connect over simulator WS
    const { ws, received } = await openWs(wsUrl);
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_E2E_01",
        callSid: "CA_E2E_01",
        from: "operator_e2e",
        to: "+10000000000",
        direction: "inbound",
        customParameters: {
          callerKey: "operator_e2e",
          entryMode: "simulator",
          scenarioId: "meridian",
        },
      }),
    );

    await waitFor(
      () => received.some((m) => m.type === "text" && m.last === true),
      3000,
      "opening greeting",
    );

    const state0 = store.getOperator("operator_e2e")!;
    assert.equal(state0.activeMission.stage, "stage1_breaker");
    const wrongWire = state0.activeMission.stage1.temptedWrongWire;
    const rightWire = state0.activeMission.stage1.correctWire;
    const expectedDoorCode = state0.activeMission.stage2.expectedCode;
    const overrideCallsign = state0.activeMission.stage3.callsign;

    // 2. Barge-in interrupt before touching wrong wire -> earns Barge-In Save!
    ws.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "I'm grabbing the red wire",
        durationUntilInterruptMs: 950,
      }),
    );
    await waitFor(
      () => (store.getOperator("operator_e2e")?.activeMission.bargeInSaves ?? 0) === 1,
      2000,
      "barge-in save recorded",
    );

    // 2b. Asking survivor to stop & repeat the meter MUST NEVER cut a wire or deduct time!
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Wait stop! Hold on, tell me the meter again!",
        last: true,
      }),
    );
    await waitFor(
      () => received.filter((m) => m.type === "text" && m.last === true).length >= 2,
      2000,
      "barge-in repeat reply",
    );
    assert.equal(store.getOperator("operator_e2e")!.activeMission.mistakes, 0);
    assert.equal(store.getOperator("operator_e2e")!.activeMission.penaltySec, 0);
    assert.equal(store.getOperator("operator_e2e")!.activeMission.stage, "stage1_breaker");

    // 3. Wrong wire test -> spark-error SFX + 30s penalty
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: `Cut ${wrongWire}`,
        last: true,
      }),
    );
    await waitFor(
      () =>
        received.some(
          (m) => m.type === "play" && String(m.source).endsWith("/audio/spark-error.wav"),
        ),
      3000,
      "spark-error SFX on wrong wire",
    );
    assert.equal(store.getOperator("operator_e2e")!.activeMission.mistakes, 1);
    assert.equal(store.getOperator("operator_e2e")!.activeMission.penaltySec, 30);

    // 4. Right wire -> power-up SFX + Stage 2 Blast Door
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: `Cut ${rightWire}`,
        last: true,
      }),
    );
    await waitFor(
      () => store.getOperator("operator_e2e")?.activeMission.stage === "stage2_door",
      3000,
      "stage2_door transition",
    );
    assert.ok(
      received.some(
        (m) => m.type === "play" && String(m.source).endsWith("/audio/power-up.wav"),
      ),
    );

    // 5. Punch exact procedural 3-digit DTMF code + '#' -> blast-door SFX + Vance en-GB hijack!
    for (const digit of `${expectedDoorCode}#`) {
      ws.send(JSON.stringify({ type: "dtmf", digit }));
    }
    await waitFor(
      () => store.getOperator("operator_e2e")?.activeMission.stage === "stage2_hijack",
      3000,
      "stage2_hijack by Director Vance",
    );
    assert.equal(store.getOperator("operator_e2e")!.activeMission.activeSpeaker, "vance");
    assert.equal(store.getOperator("operator_e2e")!.activeMission.activeLanguage, "en-GB");
    assert.ok(
      received.some(
        (m) => m.type === "play" && String(m.source).endsWith("/audio/blast-door.wav"),
      ),
    );
    assert.ok(
      received.some(
        (m) =>
          m.type === "config" &&
          (m.session as { ttsLanguage?: string } | undefined)?.ttsLanguage === "en-GB",
      ),
    );

    // 6. Smash '*' DTMF jammer -> live voice swap to IRIS Security Core (en-US)!
    ws.send(JSON.stringify({ type: "dtmf", digit: "*" }));
    await waitFor(
      () => store.getOperator("operator_e2e")?.activeMission.stage === "stage3_override",
      3000,
      "stage3_override IRIS voice swap",
    );
    assert.equal(store.getOperator("operator_e2e")!.activeMission.activeSpeaker, "iris");
    assert.equal(store.getOperator("operator_e2e")!.activeMission.activeLanguage, "en-US");
    assert.ok(
      received.some(
        (m) =>
          m.type === "config" &&
          String((m.language as { voice?: string } | undefined)?.voice || "").includes(
            "KoVIHoyLDrQyd4pGalbs",
          ) &&
          !("elevenlabsTextNormalization" in ((m.language as Record<string, unknown>) || {})),
      ),
    );

    // 7. Speak English two-word override callsign -> airlock-open SFX + back to Maya + ESCAPED!
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: overrideCallsign,
        lang: "en-US",
        last: true,
      }),
    );
    await waitFor(
      () => store.getOperator("operator_e2e")?.activeMission.stage === "escaped",
      3000,
      "mission escaped",
    );

    const finalState = store.getOperator("operator_e2e")!;
    assert.equal(finalState.activeMission.activeSpeaker, "maya");
    assert.equal(finalState.activeMission.activeLanguage, "en-US");
    assert.equal(finalState.rescuesCompleted, 1);
    assert.ok(finalState.activeMission.rank === "A" || finalState.activeMission.rank === "S" || finalState.activeMission.rank === "B");
    assert.ok(
      received.some(
        (m) => m.type === "play" && String(m.source).endsWith("/audio/airlock-open.wav"),
      ),
    );
    assert.equal(store.getLeaderboard(5).length, 1);

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("applicationReconnect restores active voice/language and speaker-events pause silence watchdog", async () => {
  const store = new DeadSignalStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const server = createDeadSignalServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 140,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    const conn1 = await openWs(wsUrl);
    conn1.ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_RECONN_01",
        callSid: "CA_RECONN_01",
        from: "operator_reconn",
        to: "+10000000000",
        direction: "inbound",
        customParameters: {
          callerKey: "operator_reconn",
          entryMode: "simulator",
          scenarioId: "beacon",
        },
      }),
    );

    await waitFor(
      () => conn1.received.some((m) => m.type === "text" && m.last === true),
      2000,
      "initial greeting",
    );

    const countBefore = conn1.received.filter((m) => m.type === "text").length;
    // Twilio speaker-event: agentSpeaking = "on" MUST suppress silence nudges!
    conn1.ws.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "on" }));
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(
      conn1.received.filter((m) => m.type === "text").length,
      countBefore,
      "silence nudge must not fire while agentSpeaking=on",
    );

    // Once agentSpeaking="off", silence watchdog fires a contextual nudge!
    conn1.ws.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));
    await waitFor(
      () => conn1.received.filter((m) => m.type === "text").length > countBefore,
      2000,
      "silence nudge after agentSpeaking=off",
    );
    conn1.ws.close();

    // Now test applicationReconnect restoring active speaker config
    const conn2 = await openWs(wsUrl);
    conn2.ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_RECONN_01",
        callSid: "CA_RECONN_01",
        from: "operator_reconn",
        to: "+10000000000",
        direction: "inbound",
        connectionType: "reconnect",
        reconnectAttempt: 1,
      }),
    );
    await waitFor(
      () => conn2.received.some((m) => m.type === "config"),
      2000,
      "reconnect config re-application",
    );
    conn2.ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("Hardening: SSE requires callerKey, voice-token rate-limits per IP, global outbound cap & graceful snapshot cleanup", async () => {
  const store = new DeadSignalStore(":memory:");
  const config = loadConfig({
    PORT: "0",
    PUBLIC_BASE_URL: "http://localhost:0",
    LLM_PROVIDER: "mock",
    VALIDATE_TWILIO_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
    TWILIO_ACCOUNT_SID: "AC00000000000000000000000000000000",
    TWILIO_API_KEY_SID: "SK00000000000000000000000000000000",
    TWILIO_API_KEY_SECRET: "test_secret_123456",
    TWILIO_TWIML_APP_SID: "AP00000000000000000000000000000000",
    MAX_VOICE_TOKENS_PER_IP_PER_HOUR: "2",
  });
  const server = createDeadSignalServer({
    config,
    store,
    llm: new MockLlmAdapter(),
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/simulator`;

  try {
    // 1. /api/events without callerKey returns 400
    assert.equal((await fetch(`${baseUrl}/api/events`)).status, 400);

    // 2. /api/voice-token enforces per-IP hourly rate limit
    const reqInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "op_judge_1" }),
    };
    assert.equal((await fetch(`${baseUrl}/api/voice-token`, reqInit)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/voice-token`, reqInit)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/voice-token`, reqInit)).status, 429);

    // 3. Global 24h outbound rate limit cap
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550111", 3, 2).allowed, true);
    assert.equal(store.checkAndRecordOutboundRateLimit("+14155550112", 3, 2).allowed, true);
    const blocked = store.checkAndRecordOutboundRateLimit("+14155550113", 3, 2);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.reason, "global");

    // 4. Graceful end_call deletes reconnect snapshot
    const { ws, received } = await openWs(wsUrl);
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_END_CLEANUP",
        callSid: "CA_END_1",
        from: "op_cleanup",
        to: "+10000000000",
        customParameters: {
          callerKey: "op_cleanup",
          entryMode: "simulator",
          scenarioId: "meridian",
        },
      }),
    );
    await waitFor(() => received.some((m) => m.type === "text" && m.last === true));
    assert.ok(store.getSessionSnapshot("VX_END_CLEANUP"));

    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Goodbye, hang up!", last: true }));
    await waitFor(() => received.some((m) => m.type === "end"));
    assert.equal(store.getSessionSnapshot("VX_END_CLEANUP"), null);
    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});
