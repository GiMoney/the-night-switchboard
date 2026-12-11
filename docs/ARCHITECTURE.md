# Architecture — The Night Switchboard

## System Overview

**The Night Switchboard** runs an entire 5-character 1947 hotel mystery inside a **single unbroken Twilio Conversation Relay call**. Instead of wiring a single chatbot persona to a phone line, the hotel's telephone switchboard *is* the user interface—leveraging Twilio's real-time WebSocket protocol for mid-call voice switching, bilingual French/English switching, telephone keypad (DTMF) extension dialing, barge-in interruption tracking, automatic reconnection, and outbound informant callbacks.

```mermaid
flowchart TB
    subgraph CallerChannels["Caller Entry Channels"]
        PSTN["Phone Caller (PSTN)<br/>Dials Twilio Number"]
        WebRTC["Browser Judge / Player<br/>Twilio Voice JS SDK (WebRTC)"]
        Outbound["Outbound Informant Call<br/>Twilio REST calls.create()"]
    end

    subgraph TwilioCloud["Twilio Programmable Voice + Conversation Relay"]
        VoiceWebhook["TwiML Webhook<br/>POST /twiml"]
        CR["Conversation Relay<br/>• Deepgram nova-3 (multi STT)<br/>• ElevenLabs v4 TTS + Audio Tags<br/>• Turn Detection + Echo Filtering<br/>• DTMF + Barge-In Interrupts<br/>• applicationReconnect"]
    end

    subgraph AppServer["Node.js 22 + TypeScript Server"]
        Sec["Security & Anti-Fraud<br/>• X-Twilio-Signature (HTTP + WS)<br/>• E.164 Prefix + 24h Rate Cap<br/>• Max Call Duration Guard"]
        Session["ConversationRelaySession<br/>• Token Streamer + AbortController<br/>• utteranceUntilInterrupt Sync<br/>• DTMF Extension Parser<br/>• Dynamic config Voice/Lang Switch<br/>• Silence Watchdog"]
        Audio["Pure-TS WAV Synth<br/>/audio/patch-ring.wav<br/>/audio/click.wav"]
        LLM["Streaming LLM Adapter<br/>Anthropic Claude / OpenAI /<br/>Google Gemini / Mock NPC"]
        DB[("SQLite (node:sqlite)<br/>• Cross-Call Caller Memory<br/>• Clues & Contradictions<br/>• Active Session Snapshots")]
        SSE["SSE Telemetry Bus<br/>GET /api/events"]
    end

    subgraph CaseBoard["Live Retro Switchboard & Case Board UI"]
        UI["Real-Time Corkboard + Brass Jacks<br/>• Clues Pinned Live via Tool Calls<br/>• Suspect Nervousness & Interrupt Meters<br/>• Live Twilio Protocol Telemetry + TTFT"]
    end

    PSTN --> VoiceWebhook
    WebRTC --> VoiceWebhook
    Outbound --> VoiceWebhook
    VoiceWebhook -->|"TwiML <Connect><ConversationRelay><br/>+ 4 <Language> + <Parameter>"| CR
    CR <-->|"wss:// /ws/conversation-relay<br/>JSON: setup, prompt, dtmf, interrupt,<br/>text, play, config, info, end"| Sec
    Sec --> Session
    Session -->|"Stream tokens + Tool loop"| LLM
    Session -->|"Play inline patch ring"| Audio
    Session <--> DB
    Session --> SSE
    SSE --> UI
    UI -->|"POST /api/voice-token"| WebRTC
    UI -->|"POST /api/outbound-call"| Outbound
```

---

## Core Twilio Conversation Relay Flows

### 1. Mid-Call Multi-Character Voice Switching (Zero Call Drops)

When the caller says *"Patch me to Clara in 312"* (triggering the `patch_extension` LLM tool) **or** presses `3` `1` `2` on their phone keypad (`dtmf` messages):

1. Any active LLM token stream is aborted immediately (`AbortController`).
2. The server sends `{"type": "play", "source": "https://.../audio/patch-ring.wav", "loop": 1, "preemptible": false, "interruptible": false}` to play a synthesized 1947 brass switchboard plug click and vintage dual-tone ringback.
3. The server sends a Conversation Relay **`config`** WebSocket message switching `ttsProvider`, `voice`, `ttsLanguage`, and room-specific Deepgram STT `hints` atomically:
   ```json
   {
     "type": "config",
     "language": {
       "code": "en-US",
       "ttsProvider": "ElevenLabs",
       "voice": "a5n9pJUnAhX4fn7lx3uo-v4-0.35_0.8",
       "hints": "Clara,Moreau,passkey,Doctor Croft,promissory note,bonjour,couloir"
     },
     "session": {
       "ttsLanguage": "en-US"
     }
   }
   ```
4. All 4 character languages (`en-US`, `en-GB`, `en-AU`, `fr-FR`) are pre-declared as `<Language>` elements inside `<ConversationRelay>` TwiML so dynamic updates never fail with error `64106`.
5. The server immediately sends Clara's greeting (`{"type": "text", "token": "...", "last": true}`), which Twilio synthesizes in Clara's voice on the exact same phone call.

### 2. True Barge-In Interruption Reconciliation

When a caller cuts off a suspect mid-sentence:

1. Twilio immediately halts TTS playback and sends:
   ```json
   {
     "type": "interrupt",
     "utteranceUntilInterrupt": "Quite tragic about Arthur",
     "durationUntilInterruptMs": 380
   }
   ```
2. `ConversationRelaySession.handleInterrupt()` aborts the in-flight LLM stream, truncates the stored assistant turn in SQLite to `utteranceUntilInterrupt` (so the LLM never thinks it finished saying a clue the caller didn't hear), increments the suspect's `interruptedCount` and `nervousness` meter, and injects an interruption note into the next system prompt so the suspect reacts in character to being cut off.

### 3. Live Bilingual English / French Switching

With `transcriptionLanguage="multi"` on Deepgram `nova-3-general`, Conversation Relay attaches the detected BCP-47 `lang` tag to every `prompt`. When talking to Clara Moreau (Room 312), either Deepgram detecting `fr-*` speech or the LLM calling `switch_language("fr-FR")` sends a `config` message switching TTS live to `fr-FR`—and Clara confides Dr. Croft's `$40,000` promissory note motive in French.

### 4. Connection-Drop Recovery (`applicationReconnect="true"`)

Whenever the caller connects or changes extension/language, `active_sessions` in SQLite persists `{ sessionId, callSid, callerKey, activeExtension, activeLanguage }`. If a container restarts or a network drop triggers Twilio's `setup` message with `connectionType: "reconnect"`, the server restores the exact room extension, re-emits the active character's `config` message, and continues seamlessly without resetting the mystery.

### 5. Security & Anti-Fraud Guardrails

- **Webhook & WebSocket Signature Validation**: Validates `X-Twilio-Signature` on `/twiml`, `/connect-action`, and the `/ws/conversation-relay` WebSocket upgrade when `TWILIO_VALIDATE_SIGNATURE=true`.
- **Outbound Abuse Protection**: Enforces strict E.164 validation, configurable country-prefix allowlist (`OUTBOUND_ALLOWED_PREFIXES=+1`), optional shared demo PIN (`OUTBOUND_DEMO_PIN`), and a SQLite-backed rolling 24-hour cap (`MAX_OUTBOUND_PER_NUMBER_PER_DAY=3`).
- **Runaway Call Protection**: Automatic `MAX_CALL_DURATION_SECONDS` timer signs off in character and returns clean `end` + `handoffData` TwiML so stray calls cannot drain Twilio credit.
