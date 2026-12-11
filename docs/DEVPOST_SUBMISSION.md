# Devpost Submission Kit — The Night Switchboard

Use this checklist and copy kit to request your Twilio promo code, record your sub-3-minute YouTube video, and submit cleanly before **January 25, 2027 @ 5:00 PM PT**.

---

## 1. Twilio $25 Promo Code Form Blurb

Form URL (confirmed by hackathon manager): `https://forms.gle/uZXYCduqDdz7wAm48`

> **Track 2 (The Voice-First NPC):** *The Night Switchboard* is a 1947 hotel mystery played entirely over a live Twilio Conversation Relay phone call, where callers dial room extensions via voice or DTMF to interrogate five distinct suspects whose TTS voices, accents, and French/English languages switch live mid-call. It uses Conversation Relay's `config` messages, barge-in interruption tracking, ElevenLabs v4 audio tags, tool calling, outbound informant callbacks, and persistent cross-call caller memory.

---

## 2. Devpost Submission Text Draft

### Inspiration
Most voice AI demos wrap a single generic chatbot around a phone line. For Track 2 (The Voice-First NPC), we wanted an experience where **the telephone itself is the world**: a 1947 storm-locked hotel switchboard where you never hang up, never hear robotic menus, and every extension you dial connects you live to another suspect hiding a secret.

### What It Does
**The Night Switchboard** drops callers into **Hotel Bellweather at 1:14 AM on November 14, 1947**. Art dealer Arthur Vance has been found sedated inside Penthouse 501 with his sapphire locket missing.

Callers dial a real Twilio phone number (or pick up the browser receiver via the Twilio Voice JS SDK) and investigate across **five live voice characters on one continuous call**:
- **Ext. 0 — Mabel (Switchboard Operator):** Reads the 1947 hotel call ledger via tool calls and patches you to any room.
- **Ext. 204 — Eddie Vance (Indebted Nephew):** Nervous, defensive, and rattled when you interrupt him mid-alibi.
- **Ext. 312 — Clara Moreau (Parisian Lounge Singer):** Speaks English and switches seamlessly to **French (`fr-FR`) mid-call** when addressed in French or pressed about the real motive.
- **Ext. 409 — Dr. Julian Croft (British House Physician):** Smooth and composed until you confront him with hard contradictions from Mabel's log and Penthouse 501 forensics.
- **Ext. 501 — Sergeant Roy Hale (Crime-Scene Detective):** Inspects physical evidence in Penthouse 501 on command and takes your final arrest accusation.

While you talk, a companion **Live Detective's Case Board** updates in real time via Server-Sent Events—pinning uncovered clues, flashing exposed lies, raising suspect nervousness meters, and displaying live Conversation Relay protocol telemetry and latency. Hang up and call back later, and Mabel remembers your progress.

### How We Built It (Twilio Stack)
- **Twilio Conversation Relay (`<Connect><ConversationRelay>`):** Real-time speech recognition (`Deepgram nova-3-general` with `transcriptionLanguage="multi"`), expressive TTS (`ElevenLabs v4` with inline audio tags like `[whispering]`, `[gasp]`, `[sighs]`), semantics-aware `turnDetection`, `echoPromptFiltering`, `ignoreBackchannel`, and `applicationReconnect="true"`.
- **Dynamic Mid-Call Voice & Language Switching (`config`):** Patching extensions via voice (`patch_extension` tool) or telephone keypad (`dtmf` events for `0`, `204`, `312`, `409`, `501`) plays an original synthesized 1947 switchboard ringback WAV via `{"type": "play"}` and atomically updates `voice`, `ttsLanguage`, and room-specific STT `hints` over the same WebSocket without dropping the call.
- **True Barge-In Interruption Reconciliation (`interrupt`):** Immediately aborts the streaming LLM response via `AbortController`, reconciles stored conversation history to Twilio's exact `utteranceUntilInterrupt`, and injects interruption awareness so suspects react naturally to being cut off.
- **Twilio Voice JS SDK (WebRTC) + Outbound REST API:** Judges can dial the Twilio phone number, click **Pick Up WebRTC Receiver** directly in the browser, or trigger a live **Outbound Informant Callback** (`client.calls.create`) to their own phone.
- **Security & Persistence:** `X-Twilio-Signature` validation on both HTTP webhooks and WebSocket upgrades, E.164 prefix + daily rate limits on outbound calls, and SQLite (`node:sqlite`) persistence for cross-call caller memory and reconnect session snapshots.

### Challenges We Ran Into
- Keeping multi-character conversations accurate when callers interrupt mid-sentence required reconciling streamed tokens with `utteranceUntilInterrupt` so the model never assumes the caller heard words that were cut off.
- Pre-declaring all four character language profiles (`en-US`, `en-GB`, `en-AU`, `fr-FR`) in `<ConversationRelay>` TwiML ensured mid-call `config` voice and language switches execute cleanly without provider configuration errors.

### What's Next
- Adding episodic seasonal cases at Hotel Bellweather with procedural suspect graphs.
- Integrating Twilio Conversation Intelligence operators for post-case detective debrief scorecards.

---

## 3. Sub-3-Minute YouTube Demo Script (Target: 2:30)

> **Golden Rule from Devpost:** Show a **real live call working in the first 10–15 seconds**. Start logged in, skip setup screens, cut dead air, and use no copyrighted music.

| Time | Visual (Split Screen: Phone/WebRTC + Case Board) | Live Action / Narration |
| --- | --- | --- |
| **0:00 – 0:15** | Split-screen live Case Board + live call connecting immediately. | **Live call picks up right away!** Mabel answers in her 1947 operator voice. *(Caller says)*: *"Mabel, check tonight's switchboard call log."* Watch tool call `check_switchboard_log` pin **Clue #1** (*11:40 PM: Room 409 called 501*) live onto the corkboard! |
| **0:15 – 0:45** | Highlight the Switchboard Jacks + Telemetry Strip on right. | *(Caller presses **`3` `1` `2`** on keypad — show DTMF events + synthesized ringback WAV + `config` voice switch!)* Clara Moreau answers in her new voice on the **exact same call**. |
| **0:45 – 1:15** | Zoom briefly on `interrupt` and `language_switch` telemetry badges. | **Cut Clara off mid-sentence** (live barge-in!) and ask in French: *"Bonsoir Clara, quel est le secret du docteur Croft?"* Watch Deepgram `multi` + `config` switch Clara live to **`fr-FR`**, whispering Croft's $40,000 IOU motive in French while **Clue #5** pins live! |
| **1:15 – 1:45** | Switch to Room `409`; show nervousness meter spike + red contradiction card. | Dial **`4` `0` `9`** → Dr. Croft answers in a British voice. Confront him: *"Mabel's log proves you called 501 at 11:40—you lied!"* Watch `record_contradiction` flash crimson and Croft crack! |
| **1:45 – 2:10** | Dial `501`; inspect service door latch; accuse Dr. Croft → green **CASE SOLVED** banner! | Dial **`5` `0` `1`** → Sgt. Hale inspects the service door (`J.C.` cufflink pinned!), then accuse Dr. Croft → **Case Solved (Score 90+/100)!** |
| **2:10 – 2:30** | Quick flash of Architecture Diagram + Outbound Callback trigger + returning-caller memory note. | 20-second voiceover recap: *"Built end-to-end with Twilio Conversation Relay, ElevenLabs v4, Deepgram multi, dynamic `config` voice/language switching, DTMF, WebRTC Voice SDK, and outbound callbacks. Call the number in our submission to try solving Case #501 yourself!"* |

---

## 4. Pre-Submission & Post-Deadline Checklist

- [x] Personal GitHub repo created and pushed publicly at `https://github.com/GiMoney/the-night-switchboard` with MIT License visible in GitHub's **About** panel (and `.env` gitignored).
- [ ] Deploy to Render in 1 click: `https://render.com/deploy?repo=https://github.com/GiMoney/the-night-switchboard` (set `PUBLIC_BASE_URL=https://<your-service>.onrender.com`, `GROQ_API_KEY`, and your Twilio credentials).
- [ ] Enable Twilio's **Predictive and Generative AI/ML Features Addendum** in Twilio Console → Voice → Settings → Privacy & Security.
- [ ] Run `npm run setup:twilio` (with `PUBLIC_BASE_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` in `.env`) to auto-create your WebRTC API Key, TwiML App, phone webhook, and `$20` credit guard.
- [ ] Place a full live test call on PSTN or WebRTC and verify clues update in real time.
- [ ] Upload your **< 3 minute** public YouTube video.
- [ ] Submit on [twilio.devpost.com](https://twilio.devpost.com/) with your live phone number and/or hosted WebRTC URL before **Jan 25, 2027 @ 5:00 PM PT**.
- [ ] **Freeze rule:** Do **not** push changes to the submitted repo, Devpost entry, YouTube video, or live app between **Jan 25 @ 5:00 PM PT** and **Feb 19, 2027** (keep the app live and free through **Feb 16, 2027**).
