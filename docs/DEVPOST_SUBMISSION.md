# DEAD SIGNAL — Ready-to-Submit Devpost Kit (Track 2)

Use the exact fields below when filling out your submission at:
`https://devpost.com/submit-to/31893-twilio-voice-ai-hackathon/manage/submissions`

---

## 1. Manage Team / Track
- **Track:** `Track 2: The Voice-First NPC`

## 2. Project Name
`DEAD SIGNAL`

## 3. Elevator Pitch / Tagline *(174 / 200 chars)*
`Firewatch × Keep Talking and Nobody Explodes over one live Twilio call: interrupt panicked survivors mid-sentence, punch DTMF door ciphers, jam a British villain, and escape.`

## 4. "Try It Out" Links
- **Live Hosted Demo (1-Click WebRTC Call):** `https://the-night-switchboard.onrender.com`
- **Public Open-Source Repository (MIT):** `https://github.com/GiMoney/the-night-switchboard`

## 5. Built With *(paste these tags into Devpost)*
`twilio`, `twilio-conversation-relay`, `twilio-voice-sdk`, `elevenlabs`, `deepgram`, `groq`, `typescript`, `node.js`, `express`, `websockets`, `sqlite`, `server-sent-events`, `webrtc`, `docker`, `render`

## 6. Gallery Images to Upload *(all ready in `docs/assets/`)*
1. **Thumbnail / Cover Image:** `cover.png` *(3:2 ratio)*
2. **Architecture Diagram:** `architecture.png`
3. **Live Barge-In Spotlight Screenshot:** `screenshot-live-spotlight.png`
4. **Guided Terminal Landing Screenshot:** `screenshot-landing.png`

---

## 7. Project Story *(Copy-Paste Markdown directly into Devpost)*

### Inspiration
We asked: *what makes a voice NPC impossible to replicate in a text box — and genuinely thrilling to call back?*

**Asymmetric co-op tension** (*Firewatch* meets *Keep Talking and Nobody Explodes*) is *born* for a live phone call. Inside a failing hazard chamber, the panicked survivor has the eyes, hears the alarms, and touches live wires — while **you** hold the Emergency Override Manual and telephone keypad on your screen. Neither side can survive alone.

### What it does
**DEAD SIGNAL** turns a single unbroken Twilio Conversation Relay call into a 3-stage procedural escape thriller across **3 distinct playable sectors** (*Meridian Archive Vault* with Maya Chen, *Flooded Metro Line 7* with Devon Brooks, and *Blackrock Storm Beacon* with Chief Roy Hale):

1. **Stage 1 — Breaker Box (Real Barge-In Saves):** The survivor reads a randomized voltage meter (`120V/240V/480V`) and starts grabbing the wrong wire in panic. Yelling *"WAIT—STOP!"* mid-sentence triggers Twilio's real-time `interrupt` event, stops them cold with a startled `[gasp]`, awards a **Barge-In Save**, and lets you call out the safe wire (`red`, `blue`, `yellow`, or `green`) from your glowing Breaker Table.
2. **Stage 2 — Blast Door Cipher (Tactile DTMF + Synthesized SFX):** The survivor reads a randomized Sector letter (`A`/`B`/`C`) and 3 stamped digits. You transform the digits using the highlighted rule in your manual and punch **`CODE + #`** on the keypad (or read it aloud) to trigger booming synthesized hydraulic door SFX.
3. **Stage 2.5 → Stage 3 — Mid-Call Villain Hijack & IRIS Security Core (`config` Multi-Actor Voice Swaps):** The instant the blast door opens, static hits the line and **Director Alistair Vance (`en-GB`)** hijacks your live call! Smash **`*`** on the flashing crimson keypad (or shout *"Jam signal!"*) to lock him out and route straight to **IRIS · Facility Security Core** (Autumn Veil). Speak the procedural 2-word English override callsign glowing on your terminal (e.g. `OVERRIDE PHOENIX`, `OVERRIDE VALKYRIE`, `OVERRIDE TITAN` — or `*9#` backup) to decompress the outer hatch and switch back to the survivor celebrating outside with your **Time Left** and **Rank (`S`/`A`/`B`)**.

Every call rolls a fresh procedural Mission Seed and saves your **Operator Rescue Count, Streak, Best Time Left, and Fastest Escapes Leaderboard** in SQLite — so survivors recognize returning operators on future calls.

### How we built it
- **Twilio Conversation Relay (2026 GA):** `ElevenLabs v4` curated AAA video-game voices (`Emma`, `Finn`, `Chuck`, `Edward en-GB`, `Autumn Veil`), `Deepgram nova-3-general` (`en-US` + live per-actor `hints`), `dtmfDetection`, `interruptSensitivity="medium"`, `turnDetection`, `echoPromptFiltering`, `ignoreBackchannel`, `applicationReconnect="true"`, and `events="config-updated speaker-events"`.
- **Dynamic 3-Actor Mid-Call Voice Switching (`config`):** Pre-declared `en-US` and `en-GB` `<Language>` blocks in TwiML and sent atomic WebSocket `config` updates to swap seamlessly between Survivor → British Villain → IRIS Security AI → Survivor on one unbroken call.
- **Per-Sentence ElevenLabs v4 Vocal-Direction Carrier:** Built a streaming token sanitizer that strips `<think>`/XML/markdown (preventing Twilio TTS Error `64112`) and re-applies each character's emotional tone (`[frantic, breathless]`, `[slow, low voice]`, `[calm, slowly]`, `[excited, relieved]`) on every sentence while keeping UI subtitles clean.
- **6 Pure-TypeScript Synthesized Phone SFX (`play`):** 100% original, copyright-free 16-bit PCM WAV effects tuned for telephony clarity (`/audio/incoming-ring.wav`, `/audio/power-up.wav`, `/audio/spark-error.wav`, `/audio/blast-door.wav`, `/audio/hijack-static.wav`, `/audio/airlock-open.wav`).
- **Guided Spotlight UI (SSE):** First-time 30-second briefing, persistent live **"DO THIS NOW" Objective Bar**, dynamic glowing spotlights & soft dimming so any caller knows immediately where to look or whether to speak vs. press keypad digits, plus a collapsible **`⚙ Judge Tools`** drawer.

### Challenges we ran into
1. **Twilio WebSocket `config` Error `64107`:** Including TwiML-only `elevenlabsTextNormalization` inside WebSocket `config.language` caused Twilio to atomically reject voice switches. Auditing live `configUpdated` telemetry fixed it cleanly so all 3 voice swaps confirm with zero errors.
2. **Preventing Accidental Wire Cuts on Barge-In Warnings:** Early testing showed an LLM could call `cut_conduit` when a caller yelled *"Wait stop! Do NOT touch red!"*. Gating destructive tools against the caller's actual utterance (plus negation detection) made frantic barge-in interruptions 100% safe and responsive.
3. **Keeping Character Emotion Alive Past Sentence 1:** ElevenLabs v4 streaming fades delivery tags across sentence boundaries; our sentence-boundary carrier keeps Maya breathless, Vance sinister, and IRIS composed from first word to last.

### Accomplishments that we're proud of
- **Every Twilio Primitive Is Core Gameplay:** Barge-in interrupts save lives, DTMF opens doors and jams villains, `play` delivers tactile suspense, and live `config` turns one call into a multi-actor thriller.
- **Zero-Friction Onboarding:** Playtesting showed asymmetric manuals can overwhelm new callers; adding live matched-row highlights, a pulsing Objective Bar, and simple `red/blue/yellow/green` wires made first-time players nail S-Rank escapes on their very first call.
- **Verified Live End-to-End:** 9/9 automated tests plus verified live Twilio WebRTC calls across all 3 sectors with 0 Twilio errors and 0 console errors.

### What we learned
- Conversational NPCs feel 10× more alive when the **environment reacts deterministically** (server-validated physics, real sound effects, and real time pressure) while the LLM focuses purely on snappy, human acting.
- Everyday vocabulary (`red/blue/yellow/green`, crisp English callsigns) dramatically improves real-world phone STT accuracy over obscure words or foreign-language traps.

### What's next
- Add daily global seeded speedrun challenges and co-op 2-phone conference mode via Twilio `<Conference>`.
- Add optional outbound "distress callback" mode where a survivor rings your real phone if a call disconnects mid-mission.

---

## 8. Testing Instructions for Judges *(Paste into Testing Instructions / Phone Number Field)*
- **Live Browser Call (Instant WebRTC — No Login Needed):** Open `https://the-night-switchboard.onrender.com` (note: free Render tier may take ~30–45s to wake on first load), allow microphone access, and click **ANSWER INCOMING SIGNAL**.
- **How to Play (Takes ~90 Seconds):**
  1. **Stage 1 (Voice):** Interrupt the survivor (*"Wait, stop!"*) to earn a **Barge-In Save**, then read the glowing Breaker Table row on the right and say `"Cut [COLOR]"` (red/blue/yellow/green).
  2. **Stage 2 (Keypad):** Transform the 3 digits using the highlighted Sector rule and punch **`CODE + #`** on the glowing keypad (or read the 3 digits aloud).
  3. **Stage 2.5 (Hijack):** When **Director Alistair Vance (`en-GB`)** hijacks your call, smash the flashing **`[ * JAM ]`** button!
  4. **Stage 3 (IRIS):** Read the glowing 2-word English callsign aloud (e.g. `"Override Phoenix"`, or dial `*9#` backup) to escape and earn your S/A/B Rank!
- **No Mic? Text Protocol Simulator + Live Telemetry:** Click **`⚙ Judge Tools`** in the top-right to inspect live Twilio Conversation Relay events or run the WebSocket Protocol Simulator.

---

## 9. Quick <2:30 YouTube Recording Script *(Record with QuickTime / OBS + Mic)*
- **0:00–0:15 (LIVE CALL + BARGE-IN SAVE IN FIRST 15 SECONDS):** Start already on `https://the-night-switchboard.onrender.com`. Click **ANSWER INCOMING SIGNAL**. Maya gasps live over ElevenLabs v4 — yell **"WAIT! STOP! DON'T TOUCH THAT—CUT [COLOR]!"**. Show the green `⚡ BARGE-IN SAVE!` banner, matched row highlight, and power-up SFX!
- **0:15–0:55 (STAGE 2 DTMF + DIRECTOR VANCE EN-GB HIJACK):** Maya reads Sector + 3 digits. Glance at the highlighted Sector rule and punch **`CODE + #`** on the glowing keypad → booming hydraulic blast-door SFX → static burst → screen flashes crimson as **Director Alistair Vance (`en-GB`)** hijacks your live call!
- **0:55–1:35 (SMASH `*` → IRIS VOICEPRINT → S-RANK ESCAPE):** Smash flashing **`[ * JAM ]`** → **IRIS Security Core** (Autumn Veil) swaps in live → read the glowing cyan callsign aloud → airlock decompression SFX → Maya cheers outside + **S-Rank Debrief Card** pops!
- **1:35–2:15 (HOW TWILIO POWERS IT):** Open **`⚙ Judge Tools`** to show live `barge_in_save`, `dtmf`, `sfx_play`, and `configUpdated` voice swaps, show the 3 sectors + `▶ Audition Cast` buttons, and flash `architecture.png`.
- **2:15–2:30 (CLOSE):** Show `https://the-night-switchboard.onrender.com` and `https://github.com/GiMoney/the-night-switchboard`. Upload to YouTube as **Public**!
