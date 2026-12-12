# DEAD SIGNAL — Technical Architecture

## System Overview

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  CALLER (Mobile PSTN Phone  OR  Browser Twilio Voice JS SDK WebRTC)        │
│  • Voice audio + natural barge-in interrupts + real DTMF keypad tones      │
│  • Companion Emergency Override Terminal (Live Manual + Countdown + SSE)   │
└───────────────────────────────┬──────────────────────────┬─────────────────┘
                                │ Audio / DTMF             │ HTTPS / SSE
                                ▼                          │
┌───────────────────────────────────────────────────┐      │
│  TWILIO PROGRAMMABLE VOICE + CONVERSATION RELAY   │      │
│  • POST /twiml  (X-Twilio-Signature verified)     │      │
│  • Deepgram nova-3-general (en-US + live hints)   │      │
│  • ElevenLabs v4 (pre-declared <Language>:        │      │
│      en-US survivor/IRIS · en-GB Director Vance)  │      │
│  • Speaker events (agentSpeaking/clientSpeaking/  │      │
│    mediaPlaying) + applicationReconnect="true"    │      │
└───────────────────────────────┬───────────────────┘      │
                                │ WSS /ws/conversation-relay
                                │ (X-Twilio-Signature verified)
                                ▼                          ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  DEAD SIGNAL NODE 22 + TYPESCRIPT SERVER (Render HTTPS/WSS)                │
│                                                                            │
│  1. ConversationRelaySession (src/twilio/relaySession.ts)                  │
│     • Deterministic stage state machine:                                   │
│       stage1_breaker → stage2_door → stage2_hijack → stage3_override →     │
│       escaped | failed                                                     │
│     • Real-time barge-in detection → Barge-In Save bonus                   │
│     • Instant <5ms DTMF code validation (583#, * jammer, *9# backup)       │
│     • Live mid-call `config` + `hints` actor/language switching            │
│     • Inline `play` SFX playback (/audio/*.wav, pure-TS PCM synthesis)     │
│     • StreamingTokenSanitizer (strips <think>/XML, keeps ElevenLabs cues)  │
│                                                                            │
│  2. Procedural Mission Engine (src/game/missionEngine.ts)                  │
│     • Randomizes voltage/wire rule, 3-digit Sector A/B/C cipher, & IRIS    │
│       override callsign per call; enforces server-side truth               │
│                                                                            │
│  3. Streaming LLM Adapter Pool (src/llm/)                                  │
│     • Stage-scoped tool schemas (1–2 tools per stage for fast inference)   │
│     • Groq (qwen3.8-27b + automatic 429 fallback to gpt-oss-20b/120b),     │
│       Anthropic, OpenAI, Gemini, or deterministic Mock                     │
│                                                                            │
│  4. Node 22 Built-In SQLite Store (src/storage/store.ts)                   │
│     • Cross-call Operator memory (rescues, streak, best remaining time)    │
│     • Live Fastest Escapes Leaderboard                                     │
│     • WebSocket `applicationReconnect` session snapshots                   │
│     • 24h per-number outbound call rate limiting                           │
└────────────────────────────────────────────────────────────────────────────┘
```

## Mid-Call Voice & Accent Switch Sequence

1. **TwiML Bootstrap (`/twiml`):** Declares `en-US` and `en-GB` `<Language>` elements up front so Twilio never raises Error `64106` during live switches.
2. **Stage 1 → Stage 2:** Server validates wire cut → sends `{"type": "play", "source": ".../audio/power-up.wav", "interruptible": false}` → Survivor reads out Sector + 3 stamped digits.
3. **Stage 2 → Stage 2.5 (Hijack):** Caller punches transformed 3-digit DTMF code + `#` → server validates deterministically → plays `/audio/blast-door.wav` + `/audio/hijack-static.wav` → sends live `{"type": "config", "language": {"code": "en-GB", "voice": "goT3UYdM9bhm0n2lmKQx-v4-0.52_0.85", ...}, "session": {"ttsLanguage": "en-GB", ...}}` + `hints` → Director Alistair Vance speaks immediately on the same unbroken call.
4. **Stage 2.5 → Stage 3 (IRIS Security Core):** Caller smashes `*` on keypad (or says *"jam signal"*) → plays `/audio/hijack-static.wav` → sends live `config` swap to **IRIS Security Core** (`en-US`, `O31r762Gb3WFygrEOGh0-v4-0.55_0.85`).
5. **Stage 3 → Escape:** Caller speaks the glowing two-word English override callsign (`OVERRIDE PHOENIX`, `OVERRIDE VALKYRIE`, `OVERRIDE TITAN`, `OVERRIDE MERCURY`, `OVERRIDE HORIZON`, or `OVERRIDE ATLAS` — or dials `*9#`) → IRIS verifies voiceprint → plays `/audio/airlock-open.wav` → swaps `config` back to Survivor (`en-US`) → Survivor celebrates with exact seconds remaining and Rank (`S`/`A`/`B`).

## Reliability & Latency Engineering

- **Silence Watchdog Gated by Twilio `speaker-events`:** Tracks `agentSpeaking`, `clientSpeaking`, and `mediaPlaying` (`"on"`/`"off"`) so urgent survivor check-ins never talk over active speech or SFX.
- **Micro-Interrupt Filtering:** Ignores <250ms empty echo interrupts while treating real caller speech during Stage 1 as a gameplay-rewarding **Barge-In Save**.
- **TTS Hygiene (`StreamingTokenSanitizer`):** Strips `<think>...</think>`, stray XML tags, and markdown before tokens leave the WebSocket, keeping ElevenLabs v4 synthesis error-free.
