# The Night Switchboard

**A live 1947 multi-character telephone mystery powered by Twilio Conversation Relay.**  
*Track 2: The Voice-First NPC — Twilio Voice AI Hackathon*

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/GiMoney/the-night-switchboard)

> It's 1:14 AM on November 14, 1947 at **Hotel Bellweather**. Billionaire art dealer Arthur Vance has been found sedated inside Penthouse 501 with his rare Bluebell Sapphire Locket missing—and the storm has cut the roads. Dial in as the investigating detective, press room extensions on your telephone keypad, interrupt lying suspects mid-alibi, switch into French with a Parisian witness, and crack the case before dawn.

---

## What Makes It Built for Voice (Not a Chatbot on a Phone Line)

| Twilio Conversation Relay Feature | How It Powers The Night Switchboard |
| --- | --- |
| **Dynamic Mid-Call Voice Switching (`config`)** | Patch live between **5 distinct characters & accents** (`0` Mabel, `204` Eddie, `312` Clara, `409` Dr. Croft `en-GB`, `501` Sgt. Hale `en-AU`) on **one unbroken call** without hanging up or dropping the WebSocket. |
| **Live Bilingual Switching (`multi` STT + `config`)** | Deepgram `nova-3-general` (`transcriptionLanguage="multi"`) + dynamic `fr-FR` TTS switching lets Parisian lounge singer Clara Moreau slip into French mid-call when startled or addressed in French. |
| **Expressive ElevenLabs v4 Audio Tags** | Uses verified Twilio ElevenLabs v4 voices (`-v4-0.35_0.8`) with inline emotional cues (`[whispering]`, `[gasp]`, `[sighs]`, `[nervously]`, `[clears throat]`). |
| **True Barge-In Interruption Reconciliation (`interrupt`)** | Aborts streaming LLM tokens via `AbortController`, reconciles SQLite history to Twilio's exact `utteranceUntilInterrupt`, and raises the suspect's nervousness meter so they react in character to being cut off. |
| **Telephone Keypad Extension Dialing (`dtmf`)** | Press `0` anytime to flash Mabel at the switchboard, or dial `204`, `312`, `409`, or `501` on your phone (or on-screen keypad) to play a synthesized 1947 ringback tone (`{"type": "play"}`) and patch straight into that room. |
| **Automatic Drop Recovery (`applicationReconnect="true"`)** | Persists active call extension/language snapshots in SQLite keyed by `sessionId` and restores the exact character voice on `connectionType: "reconnect"`. |
| **Persistent Cross-Call Caller Memory** | Hang up and call back later: Mabel remembers your clues, exposed lies, visit count, and suspect nervousness meters across calls. |
| **Live Case Board + WebRTC Voice SDK + Outbound Callback** | Real-time SSE web dashboard pins clues from tool calls, lets judges connect directly in the browser via **Twilio Voice JS SDK**, or triggers a live **Outbound Informant Call** (`client.calls.create`) to their phone. |
| **Production Security & Anti-Fraud Guardrails** | `X-Twilio-Signature` verification on HTTP webhooks & WebSocket upgrades, E.164 prefix allowlists, per-number 24h outbound caps, and max call duration sign-off. |

---

## Architecture

```mermaid
flowchart LR
    Caller["PSTN Phone / WebRTC Browser<br/>/ Outbound Callback"] <--> Twilio["Twilio Programmable Voice<br/>+ Conversation Relay<br/>(Deepgram multi + ElevenLabs v4)"]
    Twilio <-->|"POST /twiml + wss:// /ws/conversation-relay"| Server["Express + WS Server<br/>(Node.js 22 + TypeScript)"]
    Server <-->|"Streaming + 9 Tool Calls"| LLM["Anthropic Claude / OpenAI<br/>/ Google Gemini / Mock Engine"]
    Server <--> DB[("SQLite (node:sqlite)<br/>Cross-Call Memory &<br/>Reconnect Snapshots")]
    Server -->|"SSE /api/events"| Board["1947 Switchboard &<br/>Detective Case Board UI"]
```

For full protocol message sequences and security details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## Quick Start (Zero Credits Required to Try Locally)

Requires **Node.js >= 22.13** (uses built-in `node:sqlite`, zero native compilation).

```bash
npm install
cp .env.example .env
npm run dev
```

Open **http://localhost:3000** in your browser:
1. Without any API keys configured, the server automatically starts with the built-in **deterministic streaming NPC engine** (`LLM_PROVIDER=mock`) and the **Conversation Relay Protocol Simulator** drawer on the right.
2. Click **Start Simulator Call** (or click the numbered quick-test buttons 1–8) to watch live token streaming, DTMF `312`/`409`/`501` voice switching, French language switching, barge-in interrupts, WebSocket reconnect recovery, and clues pinning live onto the Case Board—for **$0**.
3. Add a **free, no-credit-card LLM key** to `.env` to switch immediately from `mock` to a live LLM (`LLM_PROVIDER=auto`):
   - **Groq** *(recommended for live voice — fastest TTFT, 30 RPM / 1,000+ RPD free)*: `GROQ_API_KEY=...` from [console.groq.com/keys](https://console.groq.com/keys)
   - **Google Gemini AI Studio** *(500 req/day free on `gemini-3.5-flash-lite`)*: `GEMINI_API_KEY=...` from [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
   - **GitHub Models** *(free with a GitHub PAT)*: set `OPENAI_API_KEY=<PAT>`, `OPENAI_BASE_URL=https://models.github.ai/inference`, and `OPENAI_MODEL=openai/gpt-4.1-mini`
   - Or use `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / local Ollama (`OPENAI_BASE_URL=http://localhost:11434/v1`).

---

## Connecting to Real Twilio Voice Calls

### Step 1: Enable Conversation Relay in Twilio Console
1. Upgrade your Twilio account (using your hackathon $25 promo code under **Billing → Add more funds → Redeem promo code**; free trial accounts do not include Conversation Relay).
2. In the Twilio Console, go to **Voice → Settings → Privacy & Security** (or **General Settings**) and accept the **Predictive and Generative AI/ML Features Addendum**.

### Step 2: Expose Your Server Over HTTPS / WSS
For local development:
```bash
ngrok http 3000
```
Set `PUBLIC_BASE_URL=https://<your-ngrok-domain>` in `.env` and restart `npm run dev`.  
For public judging (kept live through **Feb 16, 2027**), deploy with the included `Dockerfile`, `render.yaml`, or `fly.toml`, and set `TWILIO_VALIDATE_SIGNATURE=true`.

### Step 3: Auto-Configure Twilio (One Command)
Once you have your `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `PUBLIC_BASE_URL` in `.env`, run:
```bash
npm run setup:twilio
```
This automatically creates your Twilio Standard API Key (`TWILIO_API_KEY_SID` / `TWILIO_API_KEY_SECRET`), creates/updates your TwiML App (`TWILIO_TWIML_APP_SID` → `POST /twiml`), wires your purchased Twilio phone number's Voice webhook to `POST /twiml`, adds a `$20` Usage Trigger credit guard, and writes the SIDs into `.env`.

*(Prefer manual Console setup?)*
- **PSTN Phone Number:** Buy a number in **Phone Numbers → Manage → Buy a number** and set **A call comes in** to `POST https://<your-domain>/twiml`.
- **Browser WebRTC (Voice JS SDK):** Create a Standard API Key in **Account → API keys & tokens** and a TwiML App in **Voice → Manage → TwiML Apps** pointing to `POST https://<your-domain>/twiml`.

---

## Cast & Hotel Extensions

| Ext. | Character | Accent / Language | Role & Investigation Hook |
| --- | --- | --- | --- |
| **0** | **Mabel** | `en-US` | Night switchboard operator; holds the 1947 room-to-room call ledger (`check_switchboard_log`). |
| **204** | **Eddie Vance** | `en-US` | Arthur's debt-ridden nephew; lies about staying in his room, rattled by interruptions. |
| **312** | **Clara Moreau** | `en-US` ↔ `fr-FR` | Parisian lounge singer; switches live to French and knows Dr. Croft's hidden motive. |
| **409** | **Dr. Julian Croft** | `en-GB` | Smooth British house physician; deflects until confronted with hard contradictions. |
| **501** | **Sergeant Roy Hale** | `en-AU` | Crime-scene detective in Penthouse 501; inspects physical clues and takes your final accusation. |

---

## Testing & Verification

```bash
npm run typecheck
npm run build
npm test
```

The test suite (`tests/*.test.ts`) validates:
- `<Connect><ConversationRelay>` TwiML attributes, 4 pre-declared `<Language>` blocks, and returning-caller memory greetings
- `X-Twilio-Signature` validation on HTTP webhooks and WebSocket upgrades
- Anti-fraud E.164 prefix allowlisting and 24-hour SQLite outbound rate limiting
- Full live WebSocket Conversation Relay E2E flow: `setup` → streaming tool calls → DTMF `312` voice switch → `fr-FR` language switch → mid-stream `interrupt` truncation → `409` contradiction → WebSocket drop + `applicationReconnect` → `501` forensics & solved accusation

---

## License

Released under the [MIT License](./LICENSE).
