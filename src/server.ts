import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { WebSocketServer } from "ws";
import { buildPatchRingWav, buildSwitchClickWav } from "./audio/synthWav.js";
import { VOICE_CAST_METADATA, type AppConfig } from "./config.js";
import { SwitchboardEventBus } from "./events/eventBus.js";
import type { LlmAdapter } from "./llm/types.js";
import type { SwitchboardStore } from "./storage/store.js";
import {
  CASE_TITLE,
  CHARACTERS,
  CLUES,
  HOTEL_NAME,
  isValidExtension,
  SETTING_TIMESTAMP,
  SWITCHBOARD_LOG,
} from "./story/caseData.js";
import {
  createVoiceAccessToken,
  getTwilioCapabilities,
  triggerOutboundInformantCall,
} from "./twilio/client.js";
import { ConversationRelaySession } from "./twilio/relaySession.js";
import {
  validateOutboundDestination,
  validateTwilioHttpRequest,
  validateTwilioWebSocketUpgrade,
} from "./twilio/security.js";
import { buildConnectActionTwiml, buildConversationRelayTwiml } from "./twilio/twiml.js";
import type { EntryMode, ExtensionId } from "./types/game.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
const VOICE_SDK_PATH = path.resolve(
  __dirname,
  "../node_modules/@twilio/voice-sdk/dist/twilio.min.js",
);

export interface ServerDeps {
  config: AppConfig;
  store: SwitchboardStore;
  llm: LlmAdapter;
  eventBus?: SwitchboardEventBus;
  silenceTimeoutMs?: number;
}

export interface SwitchboardServer {
  app: Express;
  httpServer: http.Server;
  wss: WebSocketServer;
  eventBus: SwitchboardEventBus;
  close: () => Promise<void>;
}

export function createSwitchboardServer(deps: ServerDeps): SwitchboardServer {
  const { config, store, llm } = deps;
  const eventBus = deps.eventBus ?? new SwitchboardEventBus();
  const app = express();

  // Reverse proxies (ngrok, Render, Fly.io) forward TLS termination headers.
  app.set("trust proxy", true);
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json({ limit: "256kb" }));

  // Pre-synthesize original vintage switchboard WAV effects once at startup.
  const patchRingWav = buildPatchRingWav();
  const switchClickWav = buildSwitchClickWav();

  const activeSessions = new Set<ConversationRelaySession>();
  const startedAt = new Date().toISOString();

  // --- Static assets & bundled Twilio Voice JS SDK ---
  app.get("/vendor/twilio.min.js", (_req, res) => {
    res.sendFile(VOICE_SDK_PATH);
  });

  app.get("/audio/patch-ring.wav", (_req, res) => {
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(patchRingWav);
  });

  app.get("/audio/click.wav", (_req, res) => {
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(switchClickWav);
  });

  app.use(express.static(PUBLIC_DIR));

  // --- Health ---
  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      service: "the-night-switchboard",
      startedAt,
      llm: { provider: llm.providerName, model: llm.modelName },
      ttsProvider: config.voices.provider,
      twilio: getTwilioCapabilities(config),
      validateTwilioSignature: config.validateTwilioSignature,
      allowLocalSimulator: config.allowLocalSimulator,
    });
  });

  // --- Twilio Voice TwiML Webhook (PSTN Inbound, WebRTC TwiML App, & Outbound Callbacks) ---
  app.all("/twiml", (req, res) => {
    if (!validateTwilioHttpRequest(req, config)) {
      res.status(403).type("text/plain").send("Invalid Twilio signature.");
      return;
    }

    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const query = req.query as Record<string, string | undefined>;

    const rawFrom = String(body.From ?? query.From ?? "").trim();
    const rawCallerKey = String(
      body.callerKey ?? query.callerKey ?? rawFrom ?? "detective_guest",
    )
      .replace(/^client:/i, "")
      .trim();
    const callerKey = rawCallerKey || "detective_guest";

    const rawEntryMode = String(body.entryMode ?? query.entryMode ?? "").trim();
    const entryMode: EntryMode =
      rawEntryMode === "outbound-tip"
        ? "outbound-tip"
        : rawEntryMode === "webrtc" || rawFrom.toLowerCase().startsWith("client:")
          ? "webrtc"
          : "inbound";

    const rawExt = String(body.startingExtension ?? query.startingExtension ?? "0").trim();
    const startingExtension: ExtensionId = isValidExtension(rawExt) ? rawExt : "0";
    const clueHint = String(body.clueHint ?? query.clueHint ?? "").trim() || undefined;

    const caseState = store.getOrCreateCase(callerKey, false);
    const xml = buildConversationRelayTwiml({
      config,
      callerKey,
      caseState,
      entryMode,
      startingExtension,
      clueHint,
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

  // --- WebRTC Voice Token Endpoint (Twilio Voice JS SDK) ---
  app.post("/api/voice-token", (req, res) => {
    const caps = getTwilioCapabilities(config);
    if (!caps.webrtcConfigured) {
      res.status(503).json({
        error:
          "Twilio WebRTC Voice SDK is not configured yet. Set TWILIO_ACCOUNT_SID, TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID—or use the built-in Protocol Simulator.",
      });
      return;
    }

    const requestedIdentity =
      typeof req.body?.identity === "string" && req.body.identity.trim()
        ? req.body.identity.trim()
        : `detective_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const issued = createVoiceAccessToken(requestedIdentity, config);
      res.json(issued);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to issue Twilio Voice token.",
      });
    }
  });

  // --- Outbound Informant Callback Trigger (with Anti-Fraud Guardrails) ---
  app.post("/api/outbound-call", async (req, res) => {
    const caps = getTwilioCapabilities(config);
    if (!caps.pstnConfigured) {
      res.status(503).json({
        error:
          "Twilio PSTN credentials are not configured yet. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER in .env.",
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

    const rawPhone = String(req.body?.phoneNumber ?? "").trim();
    const validation = validateOutboundDestination(rawPhone, config);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.error || "Invalid phone number." });
      return;
    }

    const rate = store.checkAndRecordOutboundRateLimit(
      validation.normalized,
      config.maxOutboundPerNumberPerDay,
    );
    if (!rate.allowed) {
      res.status(429).json({
        error: `Daily outbound limit reached (${config.maxOutboundPerNumberPerDay} calls per 24h for this number) to protect hackathon credits.`,
      });
      return;
    }

    const clueHint =
      typeof req.body?.clueHint === "string" && req.body.clueHint.trim()
        ? req.body.clueHint.trim()
        : "check Mabel's eleven forty switchboard log—Doctor Croft in room four oh nine is lying";

    try {
      const call = await triggerOutboundInformantCall(
        validation.normalized,
        clueHint,
        config,
      );
      eventBus.emitTelemetry({
        callerKey: validation.normalized,
        kind: "outbound_call",
        summary: `Triggered live Twilio outbound informant call to ••••${validation.normalized.slice(-4)} (${call.callSid}).`,
        meta: { callSid: call.callSid, status: call.status },
      });
      res.json({
        ok: true,
        callSid: call.callSid,
        status: call.status,
        callerKey: validation.normalized,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Twilio outbound call request failed.",
      });
    }
  });

  // --- Case Board API ---
  app.get("/api/bootstrap", (_req, res) => {
    res.json({
      hotelName: HOTEL_NAME,
      caseTitle: CASE_TITLE,
      settingTimestamp: SETTING_TIMESTAMP,
      publicBaseUrl: config.publicBaseUrl,
      isPublicHttps: config.publicBaseUrl.startsWith("https://"),
      llm: { provider: llm.providerName, model: llm.modelName },
      ttsProvider: config.voices.provider,
      twilio: getTwilioCapabilities(config),
      allowLocalSimulator: config.allowLocalSimulator,
      outboundPinRequired: Boolean(config.outboundDemoPin),
      characters: Object.values(CHARACTERS).map((c) => ({
        extension: c.extension,
        name: c.name,
        role: c.role,
        roomLabel: c.roomLabel,
        tagline: c.tagline,
        ttsLanguage: c.ttsLanguage,
        secondaryLanguage: c.secondaryLanguage ?? null,
        voiceId: config.voices.byExtension[c.extension],
        voiceLabel: VOICE_CAST_METADATA[c.extension].voiceLabel,
        voiceVibe: VOICE_CAST_METADATA[c.extension].vibe,
        previewUrl: VOICE_CAST_METADATA[c.extension].previewUrl,
      })),
      cluesCatalog: Object.values(CLUES),
      switchboardLogPreviewCount: SWITCHBOARD_LOG.length,
      recentCases: store.listRecentCases(12),
      recentEvents: eventBus.getRecentEvents().slice(-40),
    });
  });

  app.get("/api/cases/:callerKey", (req, res) => {
    const callerKey = decodeURIComponent(req.params.callerKey);
    const state = store.getOrCreateCase(callerKey, false);
    res.json(state);
  });

  app.post("/api/cases/:callerKey/reset", (req, res) => {
    const callerKey = decodeURIComponent(req.params.callerKey);
    const reset = store.resetCase(callerKey);
    eventBus.emitCaseState(reset);
    res.json(reset);
  });

  // --- Live Server-Sent Events (SSE) for the Detective's Switchboard UI ---
  app.get("/api/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    res.write(`data: ${JSON.stringify({ type: "connected", timestamp: new Date().toISOString() })}\n\n`);

    const unsubscribe = eventBus.subscribe((payload) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 25_000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // --- HTTP Server + Conversation Relay WebSocket Upgrade ---
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", config.publicBaseUrl);
    if (reqUrl.pathname !== "/ws/conversation-relay") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    const auth = validateTwilioWebSocketUpgrade(req, config);
    if (!auth.allowed) {
      socket.write(
        `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\n${auth.reason || "Forbidden"}`,
      );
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
        isSimulator: auth.isSimulator,
        silenceTimeoutMs: deps.silenceTimeoutMs,
      });
      activeSessions.add(session);
      ws.on("close", () => {
        activeSessions.delete(session);
      });
    });
  });

  async function close(): Promise<void> {
    for (const session of activeSessions) {
      session.cancelScheduledCallbacks();
    }
    for (const client of wss.clients) {
      client.close(1001, "Server shutting down");
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  }

  return { app, httpServer, wss, eventBus, close };
}
