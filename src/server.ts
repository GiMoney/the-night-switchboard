import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { WebSocketServer } from "ws";
import { buildAllSfxBuffers, type SfxName } from "./audio/synthWav.js";
import type { AppConfig } from "./config.js";
import { DeadSignalEventBus } from "./events/eventBus.js";
import { BREAKER_RULES, CIPHER_RULES } from "./game/missionEngine.js";
import {
  APP_SUBTITLE,
  APP_TITLE,
  isValidScenario,
  SCENARIOS,
  VOICE_CAST,
} from "./game/scenarios.js";
import type { LlmAdapter } from "./llm/types.js";
import type { DeadSignalStore } from "./storage/store.js";
import {
  createVoiceAccessToken,
  getTwilioCapabilities,
  triggerOutboundEmergencyCall,
} from "./twilio/client.js";
import { ConversationRelaySession } from "./twilio/relaySession.js";
import {
  validateOutboundDestination,
  validateTwilioHttpRequest,
  validateTwilioWebSocketUpgrade,
} from "./twilio/security.js";
import {
  buildConnectActionTwiml,
  buildConversationRelayTwiml,
  resolveRequestedScenario,
} from "./twilio/twiml.js";
import type { EntryMode, OperatorState, ScenarioId } from "./types/game.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const VOICE_SDK_PATH = path.resolve(
  __dirname,
  "../node_modules/@twilio/voice-sdk/dist/twilio.min.js",
);

export interface ServerDeps {
  config: AppConfig;
  store: DeadSignalStore;
  llm: LlmAdapter;
  eventBus?: DeadSignalEventBus;
  silenceTimeoutMs?: number;
}

export interface DeadSignalServer {
  app: Express;
  httpServer: http.Server;
  wss: WebSocketServer;
  eventBus: DeadSignalEventBus;
  close: () => Promise<void>;
}

/**
 * Redacts unsolved Stage 1/2 answers from browser payloads so the asymmetric
 * manual stays genuinely spoiler-free until each stage clears.
 */
function sanitizeOperatorForClient(state: OperatorState): OperatorState {
  const m = state.activeMission;
  return {
    ...state,
    activeMission: {
      ...m,
      stage1: {
        ...m.stage1,
        correctWire: m.stage1.solved || m.endedAtMs ? m.stage1.correctWire : ("red" as const),
      },
      stage2: {
        ...m.stage2,
        expectedCode: m.stage2.solved || m.endedAtMs ? m.stage2.expectedCode : "•••",
      },
    },
  };
}

export function createDeadSignalServer(deps: ServerDeps): DeadSignalServer {
  const { config, store, llm } = deps;
  const eventBus = deps.eventBus ?? new DeadSignalEventBus();
  const app = express();

  app.set("trust proxy", true);
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json({ limit: "256kb" }));

  // Pre-synthesize all 6 original cinematic phone SFX WAV buffers once at startup.
  const sfxBuffers = buildAllSfxBuffers();
  const activeSessions = new Set<ConversationRelaySession>();
  const startedAt = new Date().toISOString();

  // Sliding-window per-IP rate limiter for /api/voice-token to protect Twilio credits.
  const voiceTokenHitsByIp = new Map<string, number[]>();
  const checkVoiceTokenRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const windowMs = 60 * 60 * 1000;
    const recent = (voiceTokenHitsByIp.get(ip) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= config.maxVoiceTokensPerIpPerHour) {
      voiceTokenHitsByIp.set(ip, recent);
      return false;
    }
    recent.push(now);
    voiceTokenHitsByIp.set(ip, recent);
    if (voiceTokenHitsByIp.size > 500) {
      for (const [key, timestamps] of voiceTokenHitsByIp) {
        if (timestamps.every((ts) => now - ts >= windowMs)) {
          voiceTokenHitsByIp.delete(key);
        }
      }
    }
    return true;
  };

  // --- Bundled Twilio Voice JS SDK & Synthesized Game SFX ---
  app.get("/vendor/twilio.min.js", (_req, res) => {
    res.sendFile(VOICE_SDK_PATH);
  });

  app.get("/audio/:name.wav", (req, res) => {
    const name = req.params.name as SfxName;
    const buf = sfxBuffers[name];
    if (!buf) {
      res.status(404).type("text/plain").send("Unknown audio asset.");
      return;
    }
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(buf);
  });

  app.use(express.static(PUBLIC_DIR));

  // --- Health ---
  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "dead-signal",
      title: APP_TITLE,
      startedAt,
      llm: { provider: llm.providerName, model: llm.modelName },
      ttsProvider: config.voices.provider,
      twilio: getTwilioCapabilities(config),
      validateTwilioSignature: config.validateTwilioSignature,
      allowLocalSimulator: config.allowLocalSimulator,
    });
  });

  // --- Twilio Voice TwiML Webhook (PSTN Inbound, WebRTC TwiML App, & Outbound) ---
  app.all("/twiml", (req, res) => {
    if (!validateTwilioHttpRequest(req, config)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature.");
      return;
    }

    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const query = req.query as Record<string, string | undefined>;

    const rawFrom = String(body.From ?? query.From ?? "").trim();
    const rawCallerKey = String(
      body.callerKey ?? query.callerKey ?? rawFrom ?? "operator_web",
    )
      .replace(/^client:/i, "")
      .trim();
    const callerKey = rawCallerKey || "operator_web";

    const rawEntryMode = String(body.entryMode ?? query.entryMode ?? "").trim();
    const entryMode: EntryMode =
      rawEntryMode === "outbound-callback"
        ? "outbound-callback"
        : rawEntryMode === "webrtc" || rawFrom.toLowerCase().startsWith("client:")
          ? "webrtc"
          : "inbound";

    const scenarioId = resolveRequestedScenario(body.scenarioId ?? query.scenarioId);

    // Start a fresh procedural mission for this live call (preserving operator's cross-call record!)
    const operator = store.startFreshMission(callerKey, scenarioId, {
      incrementCallCount: false,
    });
    eventBus.emitOperatorState(operator);

    const xml = buildConversationRelayTwiml({
      config,
      callerKey,
      operator,
      mission: operator.activeMission,
      entryMode,
    });

    res.status(200).type("text/xml").send(xml);
  });

  // --- Twilio <Connect action="/connect-action"> Webhook ---
  app.post("/connect-action", (req, res) => {
    if (!validateTwilioHttpRequest(req, config)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature.");
      return;
    }
    const handoffData =
      typeof req.body?.HandoffData === "string" ? req.body.HandoffData : undefined;
    const xml = buildConnectActionTwiml(handoffData);
    res.status(200).type("text/xml").send(xml);
  });

  // --- WebRTC Voice Access Token (Twilio Voice JS SDK) ---
  app.post("/api/voice-token", (req, res) => {
    const caps = getTwilioCapabilities(config);
    if (!caps.webrtcConfigured) {
      res.status(503).json({
        error:
          "Twilio WebRTC Voice SDK is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID.",
      });
      return;
    }

    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    if (!checkVoiceTokenRateLimit(clientIp)) {
      res.setHeader("Retry-After", "3600");
      res.status(429).json({
        error: "Hourly voice token limit reached for this IP. Please try again later.",
      });
      return;
    }

    const requestedIdentity =
      typeof req.body?.identity === "string" && req.body.identity.trim()
        ? req.body.identity.trim()
        : `operator_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const issued = createVoiceAccessToken(requestedIdentity, config);
      res.json(issued);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to issue Twilio Voice token.",
      });
    }
  });

  // --- Outbound Emergency Call Trigger (Anti-Fraud Guarded) ---
  app.post("/api/outbound-call", async (req, res) => {
    const caps = getTwilioCapabilities(config);
    if (!caps.pstnConfigured) {
      res.status(503).json({
        error:
          "Outbound PSTN calls require TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER.",
      });
      return;
    }

    if (config.outboundDemoPin) {
      const providedPin = String(req.body?.pin ?? "").trim();
      if (providedPin !== config.outboundDemoPin) {
        res.status(403).json({ error: "Invalid outbound demo PIN." });
        return;
      }
    }

    const toRaw = String(req.body?.to ?? "").trim();
    const scenarioId = resolveRequestedScenario(
      typeof req.body?.scenarioId === "string" ? req.body.scenarioId : undefined,
    );

    const validation = validateOutboundDestination(toRaw, config);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error || "Invalid destination number." });
      return;
    }

    const limit = store.checkAndRecordOutboundRateLimit(
      validation.normalized,
      config.maxOutboundPerNumberPerDay,
      config.maxGlobalOutboundPerDay,
    );
    if (!limit.allowed) {
      res.status(429).json({
        error:
          limit.reason === "global"
            ? `Daily global outbound demo cap (${config.maxGlobalOutboundPerDay} calls / 24h) reached.`
            : `Daily outbound cap (${config.maxOutboundPerNumberPerDay} calls / 24h) reached for ${validation.normalized}.`,
      });
      return;
    }

    try {
      const call = await triggerOutboundEmergencyCall(
        validation.normalized,
        scenarioId,
        config,
      );
      eventBus.emitTelemetry({
        callerKey: validation.normalized,
        kind: "outbound_call",
        summary: `Triggered live outbound emergency signal (${SCENARIOS[scenarioId].title}) to ••••${validation.normalized.slice(-4)} (CallSid ${call.callSid})`,
        meta: { callSid: call.callSid, status: call.status, scenarioId },
      });
      res.json({
        ok: true,
        callSid: call.callSid,
        status: call.status,
        remainingToday: Math.max(0, config.maxOutboundPerNumberPerDay - limit.usedInLast24h),
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Twilio failed to place outbound call.",
      });
    }
  });

  // --- Bootstrap Payload for Emergency Relay Terminal UI ---
  app.get("/api/bootstrap", (req, res) => {
    const callerKey =
      typeof req.query.callerKey === "string" && req.query.callerKey.trim()
        ? req.query.callerKey.trim()
        : "operator_web";
    const operator = store.getOrCreateOperator(callerKey);

    res.json({
      title: APP_TITLE,
      subtitle: APP_SUBTITLE,
      llm: { provider: llm.providerName, model: llm.modelName },
      ttsProvider: config.voices.provider,
      twilio: getTwilioCapabilities(config),
      allowLocalSimulator: config.allowLocalSimulator,
      outboundPinRequired: Boolean(config.outboundDemoPin),
      scenarios: Object.values(SCENARIOS).map((s) => ({
        ...s,
        voiceId: config.voices.bySpeaker[s.survivorId],
        actorLabel: VOICE_CAST[s.survivorId].actorLabel,
        previewUrl: VOICE_CAST[s.survivorId].previewUrl,
      })),
      voiceCast: Object.values(VOICE_CAST).map((v) => ({
        ...v,
        voiceId: config.voices.bySpeaker[v.speakerId],
      })),
      breakerRules: BREAKER_RULES.map((r) => ({
        voltage: r.voltage,
        pattern: r.pattern,
        correctWire: r.correctWire,
        manualHint: r.manualHint,
      })),
      cipherRules: CIPHER_RULES,
      operatorState: sanitizeOperatorForClient(operator),
      leaderboard: store.getLeaderboard(8),
      recentTelemetry: eventBus.getRecentEvents(callerKey).slice(-40),
    });
  });

  // --- Start Fresh Procedural Mission ---
  app.post("/api/mission/new", (req, res) => {
    const callerKey =
      typeof req.body?.callerKey === "string" && req.body.callerKey.trim()
        ? req.body.callerKey.trim()
        : "operator_web";
    const rawScenario = typeof req.body?.scenarioId === "string" ? req.body.scenarioId : "meridian";
    const scenarioId: ScenarioId = isValidScenario(rawScenario) ? rawScenario : "meridian";

    const updated = store.startFreshMission(callerKey, scenarioId, {
      incrementCallCount: false,
    });
    eventBus.emitOperatorState(updated);
    res.json({ ok: true, operatorState: sanitizeOperatorForClient(updated) });
  });

  app.post("/api/mission/wipe", (req, res) => {
    const callerKey =
      typeof req.body?.callerKey === "string" && req.body.callerKey.trim()
        ? req.body.callerKey.trim()
        : "operator_web";
    const fresh = store.wipeOperator(callerKey);
    eventBus.emitOperatorState(fresh);
    res.json({ ok: true, operatorState: sanitizeOperatorForClient(fresh) });
  });

  // --- Server-Sent Events (Live Terminal Sync) ---
  app.get("/api/events", (req, res) => {
    const filterCaller =
      typeof req.query.callerKey === "string" && req.query.callerKey.trim()
        ? req.query.callerKey.trim()
        : "";
    if (!filterCaller) {
      res.status(400).json({ error: "Query parameter callerKey is required." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeEvent("hello", { ok: true, serverTime: new Date().toISOString() });

    const unsubscribe = eventBus.subscribe((payload) => {
      if (payload.type === "telemetry") {
        if (payload.event.callerKey === filterCaller) {
          writeEvent("telemetry", payload.event);
        }
      } else if (payload.type === "operator_state") {
        if (payload.state.callerKey === filterCaller) {
          writeEvent("operator_state", sanitizeOperatorForClient(payload.state));
        }
      } else if (payload.type === "leaderboard") {
        writeEvent("leaderboard", payload.entries);
      }
    });

    const keepalive = setInterval(() => {
      res.write(": keepalive\n\n");
    }, 20_000);

    req.on("close", () => {
      clearInterval(keepalive);
      unsubscribe();
    });
  });

  // --- HTTP + WebSocket Server ---
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    if (pathname === "/ws/conversation-relay") {
      const wsCheck = validateTwilioWebSocketUpgrade(req, config);
      if (!wsCheck.allowed) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const session = new ConversationRelaySession({
          ws,
          config,
          store,
          llm,
          eventBus,
          isSimulator: wsCheck.isSimulator,
          silenceTimeoutMs: deps.silenceTimeoutMs,
        });
        activeSessions.add(session);
        ws.on("close", () => activeSessions.delete(session));
      });
      return;
    }

    if (pathname === "/ws/simulator") {
      if (!config.allowLocalSimulator) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        const session = new ConversationRelaySession({
          ws,
          config,
          store,
          llm,
          eventBus,
          isSimulator: true,
          silenceTimeoutMs: deps.silenceTimeoutMs,
        });
        activeSessions.add(session);
        ws.on("close", () => activeSessions.delete(session));
      });
      return;
    }

    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
  });

  const close = async (): Promise<void> => {
    for (const client of wss.clients) {
      client.close();
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      httpServer.close(() => resolve());
    });
  };

  return { app, httpServer, wss, eventBus, close };
}
