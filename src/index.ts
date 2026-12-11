import { loadConfig, toWebSocketUrl } from "./config.js";
import { createLlmAdapter } from "./llm/factory.js";
import { createDeadSignalServer } from "./server.js";
import { DeadSignalStore } from "./storage/store.js";

const config = loadConfig();
const store = new DeadSignalStore(config.databasePath);
const llm = createLlmAdapter(config);

const server = createDeadSignalServer({ config, store, llm });

server.httpServer.listen(config.port, () => {
  console.log("");
  console.log("  ◉  DEAD SIGNAL — Asymmetric Co-Op Voice Thriller");
  console.log("  ─────────────────────────────────────────────────────");
  console.log(`  Terminal UI   : http://localhost:${config.port}`);
  console.log(`  TwiML Webhook : ${config.publicBaseUrl}/twiml`);
  console.log(`  Relay WS URL  : ${toWebSocketUrl(config.publicBaseUrl, "/ws/conversation-relay")}`);
  console.log(`  LLM Engine    : ${llm.providerName} (${llm.modelName})`);
  console.log(`  TTS Provider  : ${config.voices.provider}`);
  console.log(`  Sig Validation: ${config.validateTwilioSignature ? "ENABLED" : "off (local dev)"}`);
  console.log("");
});

async function shutdown(signal: string): Promise<void> {
  console.log(`\nReceived ${signal}, shutting down DEAD SIGNAL relay...`);
  await server.close();
  store.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
