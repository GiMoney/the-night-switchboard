# DEAD SIGNAL — Devpost Submission Kit

**Track:** Track 2 — The Voice-First NPC  
**Live Demo URL (1-Click Browser WebRTC Call + Judge Tools):** `https://the-night-switchboard.onrender.com`  
**Public Open-Source Repo (MIT):** `https://github.com/GiMoney/the-night-switchboard`

---

## Tagline (Short Description)
An asymmetric co-op phone thriller (*Firewatch* × *Keep Talking and Nobody Explodes*) where you interrupt a panicked survivor mid-sentence, punch DTMF codes to unseal blast doors, jam a British villain hijacking your line, and clear the IRIS security voiceprint—all on one live Twilio Conversation Relay call.

---

## Project Story (Copy-Paste into Devpost)

### Inspiration
We asked: *what makes someone genuinely **want** to pick up a phone call—and immediately call back?*  
A chatbot reading trivia over TTS doesn't need a phone. **Asymmetric co-op tension** (*Keep Talking and Nobody Explodes* meets *Firewatch*) is *born* for a live phone line: the AI character trapped inside a failing bunker can see the room, hear the alarms, and reach for live wires—while **you** hold the Emergency Override Manual and telephone keypad.

### What It Does
**DEAD SIGNAL** turns a single unbroken Twilio Conversation Relay call into a 3-stage procedural escape thriller across **3 playable sectors** (*Meridian Archive Vault* with Maya Chen, *Flooded Metro Line 7* with Devon Brooks, and *Blackrock Storm Beacon* with Chief Roy Hale):
1. **Stage 1 — Breaker Box (Real-Time Barge-In):** The survivor reads a randomized voltage meter (`120V/240V/480V`) and starts grabbing the wrong wire in panic. Interrupting them mid-sentence triggers Twilio's `interrupt` event, stops them cold with a startled `[gasp]`, and awards a **Barge-In Save** before you guide them to cut the safe conduit.
2. **Stage 2 — Blast Door Cipher (Tactile DTMF):** They read a randomized Sector letter (`A`/`B`/`C`) and 3 stamped digits. You transform the code using your on-screen manual and punch **`CODE + #`** on your keypad (or say it aloud). Our server validates the exact code and triggers a synthesized hydraulic blast-door unlock WAV.
3. **Stage 2.5 → Stage 3 — Mid-Call Villain Hijack & IRIS Security Core (`config` Multi-Actor Voice Switching):** The instant the door opens, static hits the line and **Director Alistair Vance** (`en-GB`) hijacks your call live! Smash **`*`** on your keypad to lock him out and switch straight to **IRIS**, the sleek Facility Security Core AI. Read the procedural 2-word English override callsign glowing on your terminal (`OVERRIDE PHOENIX`, `OVERRIDE TITAN`, `OVERRIDE VALKYRIE`, etc. — or dial `*9#` backup) to release the outer escape hatch and switch back to the survivor celebrating outside with your exact **Time Remaining** and **Rank (`S`/`A`/`B`)**.

Every call generates a brand-new procedural Mission Seed, guides first-time callers effortlessly with dynamic UI spotlights + a live Objective Bar, and persists your Operator rescue count, streak, fastest escape time, and global leaderboard in SQLite.

### How We Built It with Twilio
- **Twilio Conversation Relay (2026 GA):** `ElevenLabs v4` curated game voice actors with inline acting tags (`[panting]`, `[gasp]`, `[whispering]`, `[slow, low voice]`), `Deepgram nova-3-general` (`transcriptionLanguage="en-US"` + dynamic `hints`), `dtmfDetection`, `interruptSensitivity="medium"`, `turnDetection`, `applicationReconnect="true"`, and `events="config-updated speaker-events"`.
- **Dynamic Multi-Actor / Multi-Accent Switching:** Pre-declares `en-US` and `en-GB` `<Language>` blocks in TwiML and sends live WebSocket `config` messages mid-call to seamlessly switch between 3 distinct studio voice actors (Survivor → British Villain → IRIS Security AI → Survivor) on one unbroken call.
- **Original Synthesized Phone Audio (`play`):** Pure-TypeScript 16-bit PCM WAV synthesis generates 6 copyright-free cinematic phone SFX (`/audio/power-up.wav`, `/audio/spark-error.wav`, `/audio/blast-door.wav`, `/audio/hijack-static.wav`, `/audio/airlock-open.wav`, `/audio/incoming-ring.wav`).
- **Twilio Voice JS SDK (WebRTC) + Outbound PSTN:** Judges worldwide can answer an instant live WebRTC call right in the browser with zero signup—or trigger a real Twilio outbound call to their own mobile phone via `⚙ Judge Tools`.
- **Production Hardening:** Real-time `StreamingTokenSanitizer` prevents model reasoning tags/XML from triggering ElevenLabs TTS Error `64112`, Twilio `X-Twilio-Signature` validation protects both HTTP and WebSocket endpoints, and SQLite WAL stores cross-call memory, reconnect snapshots, and outbound rate limits.

---

## 2:35 YouTube Demo Video Script (Show Live Call in First 10 Seconds!)

- **0:00–0:15 (LIVE CALL HOOK — NO INTRO SLIDES!):**  
  Screen shows the dark, atmospheric **DEAD SIGNAL** Emergency Relay Terminal. Click **ANSWER INCOMING SIGNAL**. Within 3 seconds, **Maya Chen** (ElevenLabs v4) gasps over live Twilio WebRTC: *"[panting] Oh thank god someone picked up! I'm Maya, locked in Sub-Level 4—480 volts pulsing—I'm grabbing the red wire—"*  
  You yell mid-sentence: **"WAIT! STOP! DON'T TOUCH RED—CUT COBALT!"**  
  Show the green **`⚡ BARGE-IN SAVE!`** toast pop instantly, Maya gasping (`[gasp]`), cutting cobalt, and the crisp **power-up SFX** unlocking Stage 2!
- **0:15–0:55 (STAGE 2 DTMF BLAST DOOR + DIRECTOR VANCE HIJACK):**  
  Maya reads *"Sector A, digits 4-7-2"*. Camera glances at the **Door Cipher Manual** (`+1 each digit → 583#`), you punch **`5 8 3 #`** on the keypad.  
  **BOOM** — heavy metallic blast door SFX → sudden **static crackle** → screen flashes **CRIMSON** → **Director Alistair Vance** (`en-GB` velvety British voice) hijacks the exact same call live!
- **0:55–1:35 (JAMMING VANCE → IRIS SECURITY CORE → ESCAPE!):**  
  You talk back briefly to Vance (*"Not today, Vance!"*), then smash **`*` (JAM)** on the glowing crimson keypad. Static sweep → **IRIS Security Core** answers in cool, poised sci-fi English! You read the glowing cyan callsign off your terminal (**"Override Phoenix!"**) → IRIS confirms *"Voiceprint verified. Outer escape hatch releasing."* → airlock whoosh SFX → voice snaps right back to **Maya (`en-US`)** laughing breathlessly outside with your **S-Rank Debrief Card**!
- **1:35–2:15 (HOW TWILIO POWERS IT — OPEN `⚙ Judge Tools`):**  
  Pop open `⚙ Judge Tools` to show the live Conversation Relay telemetry feed (`barge_in_save`, `dtmf`, `sfx_play`, `config-updated` for `en-GB` Vance and `en-US` IRIS, sub-500ms LLM latency), show the 3 playable procedural sectors + studio voice auditions, and flash the clean architecture diagram.
- **2:15–2:35 (CALL BACK FACTOR & SIGN-OFF):**  
  Click **New Seed** to show fresh procedural codes + Operator SQLite streak/leaderboard, show the live URL `https://the-night-switchboard.onrender.com`, and invite judges to answer the signal themselves!
