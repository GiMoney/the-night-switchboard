# DEAD SIGNAL

![DEAD SIGNAL Cover](./docs/assets/cover.png)

**An asymmetric co-op phone thriller (*Firewatch* × *Keep Talking and Nobody Explodes*) powered by Twilio Conversation Relay.**

> **Live Demo (1-Click Browser WebRTC Voice Call — No Login Required):**  
> **https://the-night-switchboard.onrender.com**
>
> *Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/) — Track 2: The Voice-First NPC · Open Source (MIT)*

---

## Live Guided Spotlight UI & Architecture

| Live Stage 1 Barge-In Save & Guided Spotlight | Twilio Conversation Relay Architecture |
|---|---|
| ![DEAD SIGNAL Live Spotlight](./docs/assets/screenshot-live-spotlight.png) | ![DEAD SIGNAL Architecture](./docs/assets/architecture.png) |

---

## Why DEAD SIGNAL Must Be a Phone Call

Most voice bots are just chatbots strapped to TTS. **DEAD SIGNAL** is designed from the ground up around **asymmetric information over a live telephone line**:

- **The AI survivor has the eyes** — trapped inside a sealed hazard chamber, hearing alarms, reading voltage meters and stamped blast-door plates, and panicking under a 4:00 countdown.
- **You have the Emergency Override Manual & DTMF keypad** — on your browser terminal or mobile phone. The survivor *cannot* see your schematics, and you *cannot* see their room.

Every single Twilio Conversation Relay primitive is core gameplay, not a tech demo gimmick:

| Stage | Gameplay Moment | Twilio Conversation Relay Superpower |
|---|---|---|
| **Stage 1 · Breaker Box** | Maya / Devon / Chief Hale reads the live voltage meter and panics—reaching for the **wrong wire** mid-sentence. **Yell to interrupt them** before they touch it, then read the safe color from your schematic table. | **Sub-second barge-in `interrupt`** (awards a **Barge-In Save** bonus!) + **ElevenLabs v4** expressive audio cues (`[panting]`, `[gasp]`, `[whispering]`) + **Deepgram `nova-3-general`** + synthesized `/audio/power-up.wav` & `/audio/spark-error.wav` (`play`). |
| **Stage 2 · Blast Door Cipher** | Survivor reads the **Sector Letter (A/B/C)** and **3 stamped digits**. Transform the digits using your manual and punch **`CODE + #`** on your keypad (or speak it aloud). | **Real-time `dtmf` keypad decoding** + server-side deterministic physics (zero LLM hallucination) + booming hydraulic `/audio/blast-door.wav` (`play`). |
| **Stage 2.5 · Signal Hijack** | The instant the blast door opens, **Director Alistair Vance** (chilling British villain) hijacks the live phone call! Smash **`*`** on your keypad (or shout *"Jam signal!"*) to lock him out. | **Live mid-call `config` voice & accent swap** (`en-US` → **`en-GB`**, Edward villain actor) + `/audio/hijack-static.wav` (`play`) + instant `*` DTMF countermeasure. |
| **Stage 3 · IRIS Security Core** | Jamming Vance connects you to **IRIS**, the sleek Facility Security Core AI. Read the glowing 2-word procedural English callsign from your terminal (e.g. **`OVERRIDE PHOENIX`** / **`OVERRIDE TITAN`**) — or dial **`*9#`** backup — to pop the outer escape hatch and switch back to the survivor celebrating outside! | **Live 3-actor `config` voice swap** (`en-GB` Vance → `en-US` IRIS Security Core → `en-US` Survivor) + Deepgram `en-US` live `hints` + `/audio/airlock-open.wav` + persistent **SQLite cross-call Operator Record & Leaderboard**. |

---

## 3 Procedural Playable Sectors (Infinite Replayability)

Every single call generates a fresh randomized **Mission Seed** (different voltage/wire rule, different 3-digit door plate + Sector cipher, and different 2-word override callsign), plus remembers your **Operator Rescue Count, Streak, and Best Time Left** across calls:

1. **SECTOR 04 · Meridian Archive Vault** — **Maya Chen** (*Emma*, wry/gritty hero) trapped during a Halon oxygen purge.
2. **TUNNEL 07 · Flooded Metro Line 7** — **Devon Brooks** (*Finn*, fast-talking electrician) trapped in a stalled subway car as river water rises.
3. **TOWER 09 · Blackrock Storm Beacon** — **Chief Roy Hale** (*Chuck*, gravelly veteran) trapped in an offshore radio tower during a Category-4 lightning surge.

---

## Curated ElevenLabs v4 Voice Cast

All 5 characters use verified `isHighQuality: true` actors from Twilio's official Conversation Relay ElevenLabs catalog (with inline v4 acting tags and studio audition buttons built right into the UI):

| Character | Language | ElevenLabs v4 Voice | Role |
|---|---|---|---|
| **Maya Chen** | `en-US` | `dmWfLQZJq7wNPv9WmtiM-v4-0.38_0.85` (Emma) | Sector 04 Field Archivist |
| **Devon Brooks** | `en-US` | `vBKc2FfBKJfcZNyEt1n6-v4-0.40_0.85` (Finn) | Tunnel 07 Transit Electrician |
| **Chief Roy Hale** | `en-US` | `HIGUfNOdjuWQwwapnTRW-v4-0.45_0.85` (Chuck) | Tower 09 Veteran Engineer |
| **Director Alistair Vance** | `en-GB` | `goT3UYdM9bhm0n2lmKQx-v4-0.45_0.85` (Edward) | Mid-Call Containment Hijacker |
| **IRIS · Security Core** | `en-US` | `KoVIHoyLDrQyd4pGalbs-v4-0.52_0.85` (Autumn Veil) | Facility Voiceprint Security AI |

---

## Architecture Highlights

- **Twilio Conversation Relay (2026 GA):** `ElevenLabs v4`, `Deepgram nova-3-general` (`transcriptionLanguage="en-US"` + live per-actor `hints`), `dtmfDetection`, `interruptSensitivity="medium"`, `turnDetection`, `turnMinSilence=480`, `echoPromptFiltering`, `ignoreBackchannel`, `applicationReconnect="true"`, `events="config-updated speaker-events"`, and pre-declared `<Language>` blocks (`en-US`, `en-GB`).
- **Guided Spotlight UI:** Built-in 30-second briefing + live **"DO THIS NOW" Objective Bar** + dynamic glowing spotlights that automatically highlight the exact schematic row, Sector cipher, DTMF key, or callsign card needed at every moment while softly dimming inactive panels.
- **Real-Time Streaming Token Sanitizer (`src/llm/tokenSanitizer.ts`):** Strips reasoning tags (`<think>...</think>`), malformed XML, and markdown on the fly while preserving ElevenLabs v4 bracket cues (`[panting]`, `[whispering]`, `[gasp]`, `[slow, low voice]`), eliminating TTS Error `64112`.
- **6 Pure-TypeScript Synthesized Phone SFX (`src/audio/synthWav.ts`):** 100% original, copyright-free 16-bit PCM WAV effects tuned for telephony clarity (`/audio/incoming-ring.wav`, `/audio/power-up.wav`, `/audio/spark-error.wav`, `/audio/blast-door.wav`, `/audio/hijack-static.wav`, `/audio/airlock-open.wav`).
- **Multi-Provider Streaming LLM Pool (`src/llm/`):** First-class Groq (`qwen/qwen3.8-27b` with automatic 429 fallback across `openai/gpt-oss-20b` & `120b`), Anthropic, OpenAI, Gemini, and a zero-key deterministic Mock engine.
- **Security & Guardrails (`src/twilio/security.ts`):** `X-Twilio-Signature` validation on both HTTP (`/twiml`, `/connect-action`) and WebSocket (`/ws/conversation-relay`), plus E.164 allowlist + 24h SQLite rate limiting on outbound demo calls.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full protocol diagram and [docs/DEVPOST_SUBMISSION.md](docs/DEVPOST_SUBMISSION.md) for the hackathon submission write-up and video script.

---

## Quick Start (Local Development)

```bash
npm install
cp .env.example .env
# Add GROQ_API_KEY (or ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY) + Twilio credentials
npm run dev
```

Run the full automated test suite (8 E2E, engine, security, and sanitizer tests):

```bash
npm test
npm run typecheck
npm run build
```

Provision Twilio WebRTC API Key, TwiML App, phone webhook, and a $20 budget safeguard trigger automatically:

```bash
npm run setup:twilio -- --url https://your-public-domain.onrender.com
```

## License

MIT — see [LICENSE](LICENSE).
