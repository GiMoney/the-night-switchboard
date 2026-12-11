import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import WebSocket from "ws";
import { loadConfig } from "../src/config.js";
import { StreamingTokenSanitizer, sanitizeSpokenText } from "../src/llm/tokenSanitizer.js";
import { MockLlmAdapter } from "../src/llm/mock.js";
import { createSwitchboardServer } from "../src/server.js";
import { SwitchboardStore } from "../src/storage/store.js";
import type { OutboundRelayMessage } from "../src/types/twilio.js";

function createFrameCollector(ws: WebSocket) {
  const frames: OutboundRelayMessage[] = [];
  const waiters: Array<{
    predicate: (msg: OutboundRelayMessage) => boolean;
    resolve: (msg: OutboundRelayMessage) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString()) as OutboundRelayMessage;
    frames.push(msg);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i];
      if (w.predicate(msg)) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(msg);
      }
    }
  });

  return {
    frames,
    waitFor(
      predicate: (msg: OutboundRelayMessage) => boolean,
      label: string,
      timeoutMs = 5000,
    ): Promise<OutboundRelayMessage> {
      const existing = frames.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for WS frame: ${label}`));
        }, timeoutMs);
        waiters.push({ predicate, resolve, reject, timer });
      });
    },
    clear() {
      frames.length = 0;
    },
  };
}

test("Full Conversation Relay WebSocket E2E: setup, tool calling, DTMF voice switch, French switch, barge-in interrupt, reconnect, and solved accusation", async () => {
  const store = new SwitchboardStore(":memory:");
  const baseConfig = loadConfig({
    PORT: "0",
    LLM_PROVIDER: "mock",
    TWILIO_VALIDATE_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const llm = new MockLlmAdapter(5);

  const server = createSwitchboardServer({
    config: baseConfig,
    store,
    llm,
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const httpBase = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/conversation-relay?simulator=1`;

  try {
    // 1. Verify HTTP endpoints & synthesized WAV audio assets
    const healthRes = await fetch(`${httpBase}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; llm: { provider: string } };
    assert.equal(health.ok, true);
    assert.equal(health.llm.provider, "mock");

    const wavRes = await fetch(`${httpBase}/audio/patch-ring.wav`);
    assert.equal(wavRes.status, 200);
    const wavBuf = Buffer.from(await wavRes.arrayBuffer());
    assert.equal(wavBuf.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(wavBuf.subarray(8, 12).toString("ascii"), "WAVE");

    const sdkRes = await fetch(`${httpBase}/vendor/twilio.min.js`);
    assert.equal(sdkRes.status, 200);

    // 2. Connect Conversation Relay WebSocket & send `setup`
    const ws = new WebSocket(wsUrl);
    const collector = createFrameCollector(ws);
    await new Promise<void>((resolve) => ws.once("open", resolve));

    const sessionId = "VX_E2E_001";
    const callerKey = "e2e_detective";
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId,
        accountSid: "AC_TEST",
        callSid: "CA_E2E_001",
        from: callerKey,
        to: "+15551947501",
        connectionType: "initial",
        customParameters: { callerKey, entryMode: "simulator", startingExtension: "0" },
      }),
    );

    const greetingFrame = await collector.waitFor(
      (f) => f.type === "text" && f.last === true,
      "initial Mabel greeting",
    );
    assert.equal(greetingFrame.type, "text");
    assert.match(greetingFrame.token, /Mabel here/);

    // 3. Ask Mabel for the switchboard log -> streams tokens & unlocks clues
    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Mabel, check tonight's switchboard call log.",
        lang: "en-US",
        last: true,
      }),
    );
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Mabel log reply");
    const streamedTokens = collector.frames
      .filter((f): f is Extract<OutboundRelayMessage, { type: "text" }> => f.type === "text")
      .map((f) => f.token)
      .join("");
    assert.match(streamedTokens, /eleven forty/i);
    const stateAfterLog = store.getCase(callerKey)!;
    assert.ok(stateAfterLog.clues.some((c) => c.clueId === "call_log_409_to_501"));

    // 4. Press DTMF 3-1-2 -> plays switchboard ring, sends dynamic `config` voice switch, greets as Clara
    collector.clear();
    for (const digit of ["3", "1", "2"]) {
      ws.send(JSON.stringify({ type: "dtmf", digit }));
    }
    const playFrame = await collector.waitFor((f) => f.type === "play", "switchboard patch ring");
    assert.equal(playFrame.type, "play");
    assert.match(playFrame.source, /\/audio\/patch-ring\.wav$/);

    const configFrame = await collector.waitFor(
      (f) => f.type === "config",
      "Clara voice config switch",
    );
    assert.equal(configFrame.type, "config");

    const hintsFrame = await collector.waitFor(
      (f) => f.type === "hints",
      "Clara STT recognition hints update",
    );
    assert.equal(hintsFrame.type, "hints");
    assert.match(hintsFrame.hints, /Clara/);

    const claraGreeting = await collector.waitFor(
      (f) => f.type === "text" && f.last === true,
      "Clara greeting",
    );
    assert.equal(claraGreeting.type, "text");
    assert.match(claraGreeting.token, /Clara Moreau/);

    // 5. Speak French to Clara -> live `config` switches TTS to fr-FR & unlocks IOU motive clue
    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Bonsoir Clara, quel est le secret du docteur Croft?",
        lang: "fr-FR",
        last: true,
      }),
    );
    const frConfig = await collector.waitFor(
      (f) => f.type === "config" && f.session?.ttsLanguage === "fr-FR",
      "Clara French TTS config switch",
    );
    assert.equal(frConfig.type, "config");
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Clara French reply");
    assert.ok(store.getCase(callerKey)!.clues.some((c) => c.clueId === "clara_french_iou_motive"));

    // 6. Dial 409 (Dr. Croft) -> test mid-sentence barge-in interrupt & contradiction
    collector.clear();
    for (const digit of ["4", "0", "9"]) {
      ws.send(JSON.stringify({ type: "dtmf", digit }));
    }
    await collector.waitFor(
      (f) => f.type === "config" && f.session?.ttsLanguage === "en-GB",
      "Dr. Croft en-GB voice switch",
    );
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Croft greeting");

    // Trigger a response and interrupt mid-stream
    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Tell me your alibi for tonight, Doctor.",
        lang: "en-US",
        last: true,
      }),
    );
    await collector.waitFor((f) => f.type === "text", "first streamed token from Croft");
    ws.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "Quite tragic about Arthur",
        durationUntilInterruptMs: 380,
      }),
    );
    await new Promise((r) => setTimeout(r, 40));
    const afterInterrupt = store.getCase(callerKey)!;
    assert.equal(afterInterrupt.characterMemory["409"].interruptedCount, 1);

    // Confront Croft with Mabel's log -> exposes contradiction
    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Mabel's log proves you called 501 at 11:40, Doctor—you lied!",
        lang: "en-US",
        last: true,
      }),
    );
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Croft contradiction reply");
    assert.ok(
      store.getCase(callerKey)!.contradictions.some((c) => c.suspectExtension === "409"),
    );

    // 7. Simulate WebSocket drop + Twilio `applicationReconnect` restoring Ext 409
    ws.close();
    await new Promise((r) => setTimeout(r, 40));

    const ws2 = new WebSocket(wsUrl);
    const collector2 = createFrameCollector(ws2);
    await new Promise<void>((resolve) => ws2.once("open", resolve));
    ws2.send(
      JSON.stringify({
        type: "setup",
        sessionId,
        accountSid: "AC_TEST",
        callSid: "CA_E2E_001",
        from: callerKey,
        to: "+15551947501",
        connectionType: "reconnect",
        reconnectAttempt: 1,
      }),
    );
    const restoredConfig = await collector2.waitFor(
      (f) => f.type === "config" && f.session?.ttsLanguage === "en-GB",
      "restored Dr. Croft config on reconnect",
    );
    assert.equal(restoredConfig.type, "config");

    // 8. Dial 501 (Sgt. Hale), inspect service door, and formally accuse Dr. Croft -> Case Solved!
    collector2.clear();
    for (const digit of ["5", "0", "1"]) {
      ws2.send(JSON.stringify({ type: "dtmf", digit }));
    }
    await collector2.waitFor(
      (f) =>
        f.type === "config" &&
        f.session?.ttsLanguage === "en-US" &&
        JSON.stringify(f.language).includes("HIGUfNOdjuWQwwapnTRW"),
      "Sgt. Hale Chuck Miller en-US voice switch",
    );
    await collector2.waitFor((f) => f.type === "text" && f.last === true, "Sgt. Hale greeting");

    collector2.clear();
    ws2.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Inspect the service door latch.",
        lang: "en-US",
        last: true,
      }),
    );
    await collector2.waitFor((f) => f.type === "text" && f.last === true, "forensic inspection");
    assert.ok(store.getCase(callerKey)!.clues.some((c) => c.clueId === "forensic_jc_cufflink"));

    collector2.clear();
    ws2.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Sergeant, arrest Doctor Croft in 409 for drugging Arthur and taking his IOU!",
        lang: "en-US",
        last: true,
      }),
    );
    await collector2.waitFor((f) => f.type === "text" && f.last === true, "verdict reply");

    const finalState = store.getCase(callerKey)!;
    assert.equal(finalState.accusation?.solved, true);
    assert.ok((finalState.accusation?.score ?? 0) >= 80);

    ws2.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("Voice-requested patch_extension preserves chronological transcript order and respects Twilio agentSpeaking events", async () => {
  const store = new SwitchboardStore(":memory:");
  const baseConfig = loadConfig({
    PORT: "0",
    LLM_PROVIDER: "mock",
    TWILIO_VALIDATE_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const server = createSwitchboardServer({
    config: baseConfig,
    store,
    llm: new MockLlmAdapter(2),
    silenceTimeoutMs: 120,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/conversation-relay`);
  const collector = createFrameCollector(ws);

  try {
    await new Promise<void>((resolve) => ws.once("open", resolve));
    const callerKey = "order_check_caller";
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_ORDER_1",
        accountSid: "AC_TEST",
        callSid: "CA_ORDER_1",
        from: callerKey,
        to: "+15551947501",
        connectionType: "initial",
        customParameters: { callerKey, entryMode: "webrtc", startingExtension: "0" },
      }),
    );
    await new Promise((r) => setTimeout(r, 30));

    // Welcome greeting should be recorded on initial setup even for real WebRTC/PSTN calls.
    const initialState = store.getCase(callerKey)!;
    assert.equal(initialState.transcript.length, 1);
    assert.match(initialState.transcript[0].content, /Mabel here/);

    // While Twilio reports agentSpeaking="on", silence watchdog must NOT fire.
    ws.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "on" }));
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(
      collector.frames.some((f) => f.type === "text" && /still on the wire/i.test(f.token)),
      false,
    );

    // Ask Mabel by voice to patch to 501 -> Mabel's transition line must appear BEFORE Sgt. Hale's greeting!
    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Patch me to Sergeant Hale in room 501 please.",
        lang: "en-US",
        last: true,
      }),
    );
    await collector.waitFor(
      (f) => f.type === "text" && f.last === true && /Hale here/i.test(f.token),
      "Sgt Hale greeting after voice patch",
    );
    await new Promise((r) => setTimeout(r, 40));

    const turns = store.getCase(callerKey)!.transcript;
    const mabelPatchIdx = turns.findIndex(
      (t) => t.role === "assistant" && t.extension === "0" && /501/.test(t.content),
    );
    const haleGreetingIdx = turns.findIndex(
      (t) => t.role === "assistant" && t.extension === "501" && /Hale here/.test(t.content),
    );
    assert.ok(mabelPatchIdx >= 0, "Expected Mabel transition turn in transcript");
    assert.ok(haleGreetingIdx > mabelPatchIdx, "Expected Sgt. Hale greeting AFTER Mabel transition");

    // Once Twilio reports agentSpeaking="off", silence watchdog fires after 120ms.
    collector.clear();
    ws.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));
    const nudge = await collector.waitFor(
      (f) => f.type === "text" && /still there/i.test(f.token),
      "silence watchdog after agentSpeaking off",
    );
    assert.equal(nudge.type, "text");

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("Spoken-clue safety net auto-pins Clara's passkey & motive even if LLM omits record_clue tool call", async () => {
  const store = new SwitchboardStore(":memory:");
  const baseConfig = loadConfig({
    PORT: "0",
    TWILIO_VALIDATE_SIGNATURE: "false",
    ALLOW_LOCAL_SIMULATOR: "true",
  });
  const noToolLlm = {
    providerName: "mock" as const,
    modelName: "text-only-stub",
    async streamReply(req: { onToken: (tok: string) => void }) {
      const text =
        "He visited at eleven fifteen and my brass passkey vanished—and Arthur held his forty thousand dollar promissory note!";
      req.onToken(text);
      return {
        fullText: text,
        aborted: false,
        stoppedByTool: false,
        toolCallsExecuted: [],
        firstTokenLatencyMs: 10,
      };
    },
  };
  const server = createSwitchboardServer({
    config: baseConfig,
    store,
    llm: noToolLlm,
    silenceTimeoutMs: 60_000,
  });

  await new Promise<void>((resolve) => server.httpServer.listen(0, resolve));
  const port = (server.httpServer.address() as AddressInfo).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/conversation-relay?simulator=1`);
  const collector = createFrameCollector(ws);

  try {
    await new Promise<void>((resolve) => ws.once("open", resolve));
    const callerKey = "clue_safetynet_caller";
    ws.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX_CLUE_NET",
        accountSid: "AC_TEST",
        callSid: "CA_CLUE_NET",
        from: callerKey,
        to: "+15551947501",
        connectionType: "initial",
        customParameters: { callerKey, entryMode: "simulator", startingExtension: "312" },
      }),
    );
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Clara greeting");

    collector.clear();
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Tell me everything about Doctor Croft.",
        lang: "en-US",
        last: true,
      }),
    );
    await collector.waitFor((f) => f.type === "text" && f.last === true, "Clara spoken reply");
    await new Promise((r) => setTimeout(r, 30));

    const clues = store.getCase(callerKey)!.clues.map((c) => c.clueId);
    assert.ok(clues.includes("clara_missing_passkey"));
    assert.ok(clues.includes("clara_french_iou_motive"));

    // Phantom 0ms/empty micro-interrupt after turn finished must NOT erase Clara's spoken reply!
    ws.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "",
        durationUntilInterruptMs: 120,
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
    const lastTurn = store.getCase(callerKey)!.transcript.at(-1)!;
    assert.match(lastTurn.content, /brass passkey vanished/);

    // Duplicate trailing 1-word STT fragment ("Croft." right after "...Doctor Croft.") must be dropped
    const countBefore = store.getCase(callerKey)!.transcript.length;
    ws.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "Croft",
        lang: "en-US",
        last: true,
      }),
    );
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(store.getCase(callerKey)!.transcript.length, countBefore);

    ws.close();
  } finally {
    await server.close();
    store.close();
  }
});

test("StreamingTokenSanitizer strips </think>, <think> blocks, XML, markdown, and unknown tags while preserving ElevenLabs v4 audio tags", () => {
  const s = new StreamingTokenSanitizer();
  const chunks = [
    "<thi",
    "nk>internal reasoning</thi",
    "nk>[clears throat] **Very well**, I will cooperate.\n</th",
    "ink>\n\n[vociferous] [whispering] Keep it quiet.",
  ];
  let out = "";
  for (const c of chunks) out += s.push(c);
  out += s.flush();

  assert.equal(out.includes("</think>"), false);
  assert.equal(out.includes("internal reasoning"), false);
  assert.equal(out.includes("**"), false);
  assert.equal(out.includes("[vociferous]"), false);
  assert.match(out, /\[clears throat\]/);
  assert.match(out, /\[whispering\]/);
  assert.match(out, /Very well, I will cooperate\./);

  assert.equal(
    sanitizeSpokenText("Hello world!\n</think>\n\n"),
    "Hello world!",
  );
});
