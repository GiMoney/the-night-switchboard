const DEFAULT_CALLER_KEY = "detective_web";

const state = {
  bootstrap: null,
  selectedCallerKey: DEFAULT_CALLER_KEY,
  currentCase: null,
  telemetry: [],
  // WebRTC Twilio Voice JS SDK state
  twilioDevice: null,
  activeWebRtcCall: null,
  previewAudio: null,
  previewingExt: null,
  // Local Conversation Relay Protocol Simulator state
  simWs: null,
  simSessionId: null,
  simCurrentBuffer: "",
  simStreamingText: "",
  simTurnStartedAt: 0,
  simPendingActions: [],
  micRecognition: null,
  micListening: false,
};

const el = {
  pillPhone: document.getElementById("pill-phone"),
  pillLlm: document.getElementById("pill-llm"),
  pillTts: document.getElementById("pill-tts"),
  pillSse: document.getElementById("pill-sse"),
  readyLlm: document.getElementById("ready-llm"),
  readyTwilio: document.getElementById("ready-twilio"),
  readyHttps: document.getElementById("ready-https"),
  readyHint: document.getElementById("ready-hint"),
  callerSelect: document.getElementById("caller-select"),
  btnResetCase: document.getElementById("btn-reset-case"),
  activeLineBadge: document.getElementById("active-line-badge"),
  voiceActivity: document.getElementById("voice-activity"),
  vaLabel: document.getElementById("va-label"),
  extensionList: document.getElementById("extension-list"),
  btnWebRtcCall: document.getElementById("btn-webrtc-call"),
  btnWebRtcHangup: document.getElementById("btn-webrtc-hangup"),
  webrtcStatus: document.getElementById("webrtc-status"),
  dtmfKeypad: document.getElementById("dtmf-keypad"),
  dtmfReadout: document.getElementById("dtmf-readout"),
  outboundForm: document.getElementById("outbound-form"),
  outboundPhone: document.getElementById("outbound-phone"),
  outboundPin: document.getElementById("outbound-pin"),
  outboundStatus: document.getElementById("outbound-status"),
  btnOutboundCall: document.getElementById("btn-outbound-call"),
  chipClues: document.getElementById("chip-clues"),
  chipLies: document.getElementById("chip-lies"),
  chipCalls: document.getElementById("chip-calls"),
  verdictBanner: document.getElementById("verdict-banner"),
  clueGrid: document.getElementById("clue-grid"),
  contradictionsList: document.getElementById("contradictions-list"),
  transcriptBox: document.getElementById("transcript-box"),
  simStatus: document.getElementById("sim-status"),
  simulatorBox: document.getElementById("simulator-box"),
  btnSimConnect: document.getElementById("btn-sim-connect"),
  btnSimMic: document.getElementById("btn-sim-mic"),
  btnSimInterrupt: document.getElementById("btn-sim-interrupt"),
  btnSimReconnect: document.getElementById("btn-sim-reconnect"),
  simSpeakAudio: document.getElementById("sim-speak-audio"),
  simPromptForm: document.getElementById("sim-prompt-form"),
  simLang: document.getElementById("sim-lang"),
  simPromptInput: document.getElementById("sim-prompt-input"),
  btnSimSend: document.getElementById("btn-sim-send"),
  quickPrompts: document.getElementById("quick-prompts"),
  simLastFrame: document.getElementById("sim-last-frame"),
  telemetryFeed: document.getElementById("telemetry-feed"),
};

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatSpokenHtml(text) {
  return escapeHtml(text).replace(
    /\[([a-zA-Z ,'-]{2,30})\]/g,
    '<em class="stage-cue">($1)</em>',
  );
}

const CHARACTER_TTS_PROFILES = {
  "0": { lang: "en-US", rate: 1.06, pitch: 1.12, voiceHints: ["Samantha", "Zira", "Google US English", "Female"] },
  "204": { lang: "en-US", rate: 1.12, pitch: 0.96, voiceHints: ["Alex", "Fred", "Aaron", "Male"] },
  "312": { lang: "en-US", rate: 0.96, pitch: 1.15, voiceHints: ["Amelie", "Thomas", "Audrey", "French", "Samantha"] },
  "312:fr-FR": { lang: "fr-FR", rate: 0.98, pitch: 1.12, voiceHints: ["Amelie", "Thomas", "Google français", "fr-FR", "fr"] },
  "409": { lang: "en-GB", rate: 0.94, pitch: 0.86, voiceHints: ["Daniel", "Arthur", "Google UK English Male", "en-GB"] },
  "501": { lang: "en-AU", rate: 0.97, pitch: 0.82, voiceHints: ["Gordon", "Lee", "Karen", "en-AU"] },
};

function speakCharacterText(rawText) {
  if (!el.simSpeakAudio?.checked || !window.speechSynthesis) return;
  const spoken = String(rawText || "").replace(/\[[^\]]+\]\s*/g, "").trim();
  if (!spoken) return;

  const ext = state.currentCase?.activeExtension || "0";
  const lang = state.currentCase?.activeLanguage || "en-US";
  const profileKey = ext === "312" && lang === "fr-FR" ? "312:fr-FR" : ext;
  const profile = CHARACTER_TTS_PROFILES[profileKey] || CHARACTER_TTS_PROFILES["0"];

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(spoken);
  utter.lang = profile.lang;
  utter.rate = profile.rate;
  utter.pitch = profile.pitch;

  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    const match =
      voices.find((v) =>
        profile.voiceHints.some((h) => v.name.toLowerCase().includes(h.toLowerCase())),
      ) || voices.find((v) => v.lang.toLowerCase().startsWith(profile.lang.toLowerCase().slice(0, 5)))
        || voices.find((v) => v.lang.toLowerCase().startsWith(profile.lang.toLowerCase().slice(0, 2)));
    if (match) utter.voice = match;
  }
  window.speechSynthesis.speak(utter);
}

function updateReadinessBar(b) {
  if (!el.readyLlm) return;

  const liveLlm = b.llm.provider !== "mock";
  el.readyLlm.textContent = liveLlm ? `✓ LLM: ${b.llm.provider}` : "⚠ LLM: Mock (no key)";
  el.readyLlm.className = `readiness-item ${liveLlm ? "ok" : "warn"}`;

  const twilioReady = b.twilio.pstnConfigured || b.twilio.webrtcConfigured;
  el.readyTwilio.textContent = b.twilio.pstnConfigured
    ? `✓ Twilio Line: ${b.twilio.phoneNumber}`
    : b.twilio.webrtcConfigured
      ? "✓ Twilio WebRTC Ready"
      : "✗ Twilio Not Connected Yet";
  el.readyTwilio.className = `readiness-item ${twilioReady ? "ok" : "warn"}`;

  el.readyHttps.textContent = b.isPublicHttps
    ? `✓ Public HTTPS: ${b.publicBaseUrl}`
    : "✗ Localhost Only (needs Render or tunnel for Twilio)";
  el.readyHttps.className = `readiness-item ${b.isPublicHttps ? "ok" : "warn"}`;

  el.readyHint.textContent = twilioReady && b.isPublicHttps
    ? "Live Twilio Conversation Relay ready for hackathon judging & demo video!"
    : "Local voice preview works right now via Simulator + 🎤 Talk. Connect Twilio + Render HTTPS for real phone calls.";
}

async function init() {
  const res = await fetch("/api/bootstrap");
  state.bootstrap = await res.json();

  const b = state.bootstrap;
  updateReadinessBar(b);
  el.pillPhone.textContent = b.twilio.phoneNumber
    ? `Dial: ${b.twilio.phoneNumber}`
    : "Dial: WebRTC / Simulator";
  el.pillLlm.textContent = `LLM: ${b.llm.provider} (${b.llm.model})`;
  el.pillTts.textContent = `TTS: ${b.ttsProvider}`;

  if (b.outboundPinRequired) {
    el.outboundPin.classList.remove("hidden");
  }
  if (!b.twilio.pstnConfigured) {
    el.btnOutboundCall.disabled = true;
    el.outboundStatus.textContent =
      "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER in .env to place real outbound calls.";
  }

  if (b.twilio.webrtcConfigured) {
    el.webrtcStatus.textContent =
      "Ready — click Pick Up WebRTC Receiver to speak live via Twilio Voice JS SDK + Conversation Relay.";
  } else {
    el.btnWebRtcCall.disabled = true;
    el.webrtcStatus.textContent =
      "Add TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID to enable real Twilio WebRTC calling—or click Start Simulator Call + 🎤 Talk on the right to preview locally.";
  }

  if (!b.allowLocalSimulator) {
    el.simulatorBox.classList.add("hidden");
    el.simStatus.textContent = "SIM: DISABLED";
  }

  // Prime browser voices list early on macOS/Chrome
  if (window.speechSynthesis) {
    window.speechSynthesis.getVoices();
  }

  populateCallerDropdown(b.recentCases || []);
  state.telemetry = (b.recentEvents || []).slice().reverse();
  renderTelemetry();

  await loadCase(state.selectedCallerKey);
  connectSse();
  wireHandlers();
}

function populateCallerDropdown(cases) {
  const keys = new Map();
  keys.set(DEFAULT_CALLER_KEY, "Web / Simulator Detective");
  for (const c of cases) {
    keys.set(c.callerKey, `${c.displayLabel} (${c.clues.length} clues)`);
  }
  if (!keys.has(state.selectedCallerKey)) {
    keys.set(state.selectedCallerKey, state.selectedCallerKey);
  }

  el.callerSelect.innerHTML = "";
  for (const [key, label] of keys.entries()) {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = label;
    if (key === state.selectedCallerKey) opt.selected = true;
    el.callerSelect.appendChild(opt);
  }
}

async function loadCase(callerKey) {
  state.selectedCallerKey = callerKey;
  const res = await fetch(`/api/cases/${encodeURIComponent(callerKey)}`);
  state.currentCase = await res.json();
  renderAll();
}

function connectSse() {
  const source = new EventSource("/api/events");
  source.onopen = () => {
    el.pillSse.textContent = "SSE: Live";
  };
  source.onerror = () => {
    el.pillSse.textContent = "SSE: Reconnecting…";
  };
  source.onmessage = (evt) => {
    let payload;
    try {
      payload = JSON.parse(evt.data);
    } catch {
      return;
    }

    if (payload.type === "telemetry" && payload.event) {
      state.telemetry.unshift(payload.event);
      if (state.telemetry.length > 80) state.telemetry.pop();
      updateVoiceActivityFromEvent(payload.event);
      renderTelemetry();
    }

    if (payload.type === "case_state" && payload.state) {
      const incoming = payload.state;
      // Ensure new phone callers appear in the dropdown automatically.
      const exists = [...el.callerSelect.options].some((o) => o.value === incoming.callerKey);
      if (!exists) {
        const opt = document.createElement("option");
        opt.value = incoming.callerKey;
        opt.textContent = `${incoming.displayLabel} (${incoming.clues.length} clues)`;
        el.callerSelect.prepend(opt);
      }
      // Auto-follow if matching current caller OR if no clues on default yet and a live call starts.
      if (
        incoming.callerKey === state.selectedCallerKey ||
        (state.selectedCallerKey === DEFAULT_CALLER_KEY &&
          (!state.currentCase || state.currentCase.transcript.length === 0))
      ) {
        state.selectedCallerKey = incoming.callerKey;
        el.callerSelect.value = incoming.callerKey;
        state.currentCase = incoming;
        renderAll();
      }
    }
  };
}

function setVoiceActivity(mode, label) {
  if (!el.voiceActivity || !el.vaLabel) return;
  el.voiceActivity.className = `voice-activity ${mode || ""}`.trim();
  el.vaLabel.textContent = label;
}

function updateVoiceActivityFromEvent(evt) {
  if (!evt) return;
  if (evt.kind === "call_start") {
    setVoiceActivity("speaking", `LIVE CALL CONNECTED · Ext ${evt.extension ?? "0"} (${evt.characterName ?? "Mabel"})`);
    return;
  }
  if (evt.kind === "call_end") {
    setVoiceActivity("", "LINE IDLE — Call ended (progress saved)");
    return;
  }
  if (evt.kind === "voice_switch") {
    setVoiceActivity("patching", `☎ PATCHING → Ext ${evt.extension} (${evt.characterName})…`);
    return;
  }
  if (evt.kind === "twilio_info") {
    if (evt.summary.includes("mediaPlaying: on")) {
      setVoiceActivity("patching", "☎ RINGING SWITCHBOARD EXTENSION…");
    } else if (evt.summary.includes("agentSpeaking: on")) {
      setVoiceActivity("speaking", `🔊 CHARACTER SPEAKING · Ext ${evt.extension ?? "0"}`);
    } else if (evt.summary.includes("clientSpeaking: on")) {
      setVoiceActivity("listening", "🎙 CALLER SPEAKING…");
    } else if (evt.summary.includes("agentSpeaking: off") || evt.summary.includes("clientSpeaking: off")) {
      setVoiceActivity("listening", `🎙 LISTENING ON EXT ${evt.extension ?? "0"}`);
    }
  }
}

function renderAll() {
  if (!state.bootstrap || !state.currentCase) return;
  renderExtensions();
  renderCaseBoard();
  renderTranscript();
}

function renderExtensions() {
  const c = state.currentCase;
  const activeExt = c.activeExtension || "0";
  const chars = state.bootstrap.characters;
  const activeChar = chars.find((ch) => ch.extension === activeExt) || chars[0];

  el.activeLineBadge.textContent = `EXT ${activeExt} · ${activeChar.name.toUpperCase()} (${c.activeLanguage})`;

  el.extensionList.innerHTML = chars
    .map((ch) => {
      const mem = c.characterMemory?.[ch.extension] || {
        nervousness: 0,
        interruptedCount: 0,
        callsCount: 0,
      };
      const isActive = ch.extension === activeExt;
      const langBadge =
        isActive && ch.extension === "312"
          ? c.activeLanguage
          : ch.secondaryLanguage
            ? `${ch.ttsLanguage}/${ch.secondaryLanguage}`
            : ch.ttsLanguage;

      const isPreviewing = state.previewingExt === ch.extension;
      return `
        <div class="ext-card ${isActive ? "active" : ""}" data-patch-ext="${ch.extension}" title="Click to call or patch directly into Ext ${ch.extension}">
          <div class="lamp"></div>
          <div>
            <div class="ext-title">
              <span>Ext ${ch.extension}</span>
              <span>— ${escapeHtml(ch.name)}</span>
            </div>
            <div class="ext-role">${escapeHtml(ch.role)}</div>
            <div class="ext-voice-row">
              <span class="ext-voice-label">${escapeHtml(ch.voiceLabel || "ElevenLabs v4")}</span>
              ${
                ch.previewUrl
                  ? `<button type="button" class="btn-preview-voice ${isPreviewing ? "playing" : ""}" data-preview-ext="${ch.extension}" title="Hear ${escapeHtml(ch.name)}'s real ElevenLabs v4 voice sample">${isPreviewing ? "■ Stop" : "▶ Voice"}</button>`
                  : ""
              }
            </div>
            <div class="nerve-bar" title="Nervousness: ${mem.nervousness}/100">
              <div class="nerve-fill" style="width:${Math.min(100, mem.nervousness)}%"></div>
            </div>
          </div>
          <div class="ext-meta">
            <div>${escapeHtml(langBadge)}</div>
            <div>⚡${mem.interruptedCount} int</div>
          </div>
        </div>
      `;
    })
    .join("");
}

function renderCaseBoard() {
  const c = state.currentCase;
  const catalog = state.bootstrap.cluesCatalog;
  const unlockedMap = new Map((c.clues || []).map((item) => [item.clueId, item]));

  el.chipClues.textContent = `${unlockedMap.size} / ${catalog.length} Clues`;
  el.chipLies.textContent = `${(c.contradictions || []).length} Lies Exposed`;
  el.chipCalls.textContent = `Visit #${c.callCount || 0}`;

  if (c.accusation) {
    el.verdictBanner.classList.remove("hidden");
    el.verdictBanner.classList.toggle("failed", !c.accusation.solved);
    el.verdictBanner.innerHTML = `
      <strong>${c.accusation.solved ? "CASE SOLVED" : "WRONG COLLAR"} — Score ${c.accusation.score}/100</strong><br/>
      ${escapeHtml(c.accusation.verdictNarrative)}
    `;
  } else {
    el.verdictBanner.classList.add("hidden");
  }

  el.clueGrid.innerHTML = catalog
    .map((clue) => {
      const hit = unlockedMap.get(clue.id);
      if (hit) {
        return `
          <div class="clue-card unlocked">
            <div class="clue-card-top">
              <span class="clue-title">${escapeHtml(clue.title)}</span>
              <span class="clue-tag">${escapeHtml(clue.category)} · Ext ${clue.sourceExtension}</span>
            </div>
            <div class="clue-detail">${escapeHtml(hit.note)}</div>
          </div>
        `;
      }
      return `
        <div class="clue-card">
          <div class="clue-card-top">
            <span class="clue-title">REDACTED LEAD</span>
            <span class="clue-tag">${escapeHtml(clue.category)} · Ext ${clue.sourceExtension}</span>
          </div>
          <div class="clue-detail">Question Ext ${clue.sourceExtension} to uncover this evidence…</div>
        </div>
      `;
    })
    .join("");

  if (!c.contradictions || c.contradictions.length === 0) {
    el.contradictionsList.innerHTML =
      '<div class="empty-note">Catch a suspect lying against Mabel\'s switchboard log or Penthouse 501 forensics to crack their alibi.</div>';
  } else {
    el.contradictionsList.innerHTML = c.contradictions
      .map(
        (item) => `
          <div class="contradiction-item">
            <strong>Room ${escapeHtml(item.suspectExtension)} Caught Lying:</strong>
            ${escapeHtml(item.claim)}
            <em>(Disproved by ${escapeHtml(item.contradictingClueId)})</em>
          </div>
        `,
      )
      .join("");
  }
}

function renderTranscript() {
  const turns = state.currentCase?.transcript || [];
  const hasStreaming = Boolean(state.simStreamingText);
  if (turns.length === 0 && !hasStreaming) {
    el.transcriptBox.innerHTML =
      '<div class="empty-note">Click <strong>Start Simulator Call</strong> (or button <strong>1. Switchboard Log</strong>) on the right to start talking to Hotel Bellweather.</div>';
    return;
  }

  const parts = turns.map((t) => {
    const cls = t.role === "user" ? "turn-user" : "turn-assistant";
    const speaker = t.role === "user" ? "Detective" : `${t.characterName} (Ext ${t.extension})`;
    return `
      <div class="turn-bubble ${cls}">
        <div class="turn-meta">
          <span>${escapeHtml(speaker)}</span>
          ${t.language ? `<span>[${escapeHtml(t.language)}]</span>` : ""}
          <span>${formatTime(t.timestamp)}</span>
          ${t.interrupted ? '<span class="turn-interrupted">INTERRUPTED</span>' : ""}
        </div>
        <div>${formatSpokenHtml(t.content)}</div>
      </div>
    `;
  });

  if (hasStreaming) {
    const activeExt = state.currentCase?.activeExtension || "0";
    const activeChar =
      state.bootstrap?.characters?.find((c) => c.extension === activeExt)?.name || "Switchboard";
    parts.push(`
      <div class="turn-bubble turn-assistant turn-streaming">
        <div class="turn-meta">
          <span>${escapeHtml(activeChar)} (Ext ${escapeHtml(activeExt)})</span>
          <span>STREAMING…</span>
        </div>
        <div>${formatSpokenHtml(state.simStreamingText)}</div>
      </div>
    `);
  }

  el.transcriptBox.innerHTML = parts.join("");
  el.transcriptBox.scrollTop = el.transcriptBox.scrollHeight;
}

function renderTelemetry() {
  if (state.telemetry.length === 0) {
    el.telemetryFeed.innerHTML = '<div class="empty-note">Awaiting live Twilio Conversation Relay events…</div>';
    return;
  }

  el.telemetryFeed.innerHTML = state.telemetry
    .slice(0, 50)
    .map(
      (evt) => `
        <div class="tel-item tel-kind-${escapeHtml(evt.kind)}">
          <div class="tel-head">
            <span>${escapeHtml(evt.kind.toUpperCase())}${evt.extension ? ` · EXT ${evt.extension}` : ""}</span>
            <span>
              ${typeof evt.latencyMs === "number" ? `<span class="tel-latency">${evt.latencyMs}ms</span> · ` : ""}
              ${formatTime(evt.timestamp)}
            </span>
          </div>
          <div>${escapeHtml(evt.summary)}</div>
        </div>
      `,
    )
    .join("");
}

// --- Studio ElevenLabs Voice Audition ---
function stopVoicePreview() {
  if (state.previewAudio) {
    state.previewAudio.pause();
    state.previewAudio = null;
  }
  state.previewingExt = null;
  renderExtensions();
}

function toggleVoicePreview(ext) {
  if (state.previewingExt === ext) {
    stopVoicePreview();
    return;
  }
  stopVoicePreview();
  const ch = state.bootstrap?.characters?.find((c) => c.extension === ext);
  if (!ch?.previewUrl) return;
  const audio = new Audio(ch.previewUrl);
  state.previewAudio = audio;
  state.previewingExt = ext;
  renderExtensions();
  audio.onended = () => stopVoicePreview();
  audio.onerror = () => stopVoicePreview();
  audio.play().catch(() => stopVoicePreview());
}

// --- Twilio Voice JS SDK WebRTC Calling ---
async function startWebRtcCall(startingExtension = "0") {
  try {
    stopVoicePreview();
    if (state.simWs) {
      state.simWs.close();
      state.simWs = null;
    }
    el.btnWebRtcCall.disabled = true;
    el.webrtcStatus.textContent = "Connecting live Twilio ElevenLabs v4 voice call…";
    const tokenRes = await fetch("/api/voice-token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: state.selectedCallerKey || DEFAULT_CALLER_KEY }),
    });
    const data = await tokenRes.json();
    if (!tokenRes.ok) {
      throw new Error(data.error || "Could not obtain Twilio Voice token.");
    }

    if (state.twilioDevice) {
      state.twilioDevice.destroy();
    }

    const device = new window.Twilio.Device(data.token, {
      logLevel: 1,
      codecPreferences: ["opus", "pcmu"],
    });
    state.twilioDevice = device;

    device.on("error", (err) => {
      el.webrtcStatus.textContent = `Twilio Device error: ${err.message}`;
      el.btnWebRtcCall.disabled = false;
      el.btnWebRtcHangup.disabled = true;
    });

    const call = await device.connect({
      params: {
        callerKey: data.identity,
        entryMode: "webrtc",
        startingExtension: String(startingExtension || "0"),
      },
    });
    state.activeWebRtcCall = call;

    call.on("accept", () => {
      el.webrtcStatus.textContent = "LIVE CALL CONNECTED — Twilio WebRTC + ElevenLabs v4 Character Cast!";
      el.btnWebRtcHangup.disabled = false;
    });

    call.on("disconnect", () => {
      el.webrtcStatus.textContent = "Call ended. Your Case Board memory is saved for your next call!";
      state.activeWebRtcCall = null;
      el.btnWebRtcCall.disabled = false;
      el.btnWebRtcHangup.disabled = true;
    });

    call.on("error", (err) => {
      el.webrtcStatus.textContent = `Call error: ${err.message}`;
    });
  } catch (err) {
    el.webrtcStatus.textContent = err instanceof Error ? err.message : String(err);
    el.btnWebRtcCall.disabled = false;
  }
}

function hangupWebRtcCall() {
  if (state.activeWebRtcCall) {
    state.activeWebRtcCall.disconnect();
  }
  if (state.twilioDevice) {
    state.twilioDevice.disconnectAll();
  }
}

// --- Local Conversation Relay Protocol Simulator ---
function toggleSimulator(isReconnect = false) {
  if (state.simWs && !isReconnect) {
    state.simWs.close();
    return;
  }

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws/conversation-relay?simulator=1`);
  state.simWs = ws;

  if (!isReconnect || !state.simSessionId) {
    state.simSessionId = `VX_SIM_${Date.now()}`;
  }

  ws.onopen = () => {
    el.simStatus.textContent = isReconnect ? "SIM: RECONNECTED" : "SIM: CONNECTED";
    el.btnSimConnect.textContent = "End Simulator Call";
    el.simPromptInput.disabled = false;
    el.btnSimSend.disabled = false;
    el.btnSimInterrupt.disabled = false;
    el.btnSimReconnect.disabled = false;
    const hasSpeechRec = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    el.btnSimMic.disabled = !hasSpeechRec;
    if (!hasSpeechRec) {
      el.btnSimMic.title = "Browser SpeechRecognition unavailable (works in Chrome/Edge)";
    }

    const setupFrame = {
      type: "setup",
      sessionId: state.simSessionId,
      accountSid: "AC_LOCAL_SIMULATOR",
      callSid: `CA_SIM_${Date.now()}`,
      from: state.selectedCallerKey || DEFAULT_CALLER_KEY,
      to: state.bootstrap?.twilio?.phoneNumber || "+15551947501",
      callType: "SIMULATOR",
      direction: "inbound",
      connectionType: isReconnect ? "reconnect" : "initial",
      ...(isReconnect ? { reconnectAttempt: 1 } : {}),
      customParameters: {
        callerKey: state.selectedCallerKey || DEFAULT_CALLER_KEY,
        entryMode: "simulator",
        startingExtension: "0",
      },
    };
    ws.send(JSON.stringify(setupFrame));

    // Flush any queued prompt/DTMF action triggered while the WebSocket was opening.
    const pending = state.simPendingActions.splice(0);
    for (const action of pending) {
      setTimeout(action, 150);
    }
  };

  ws.onmessage = (evt) => {
    let frame;
    try {
      frame = JSON.parse(evt.data);
    } catch {
      return;
    }

    el.simLastFrame.textContent = JSON.stringify(frame).slice(0, 140);

    if (frame.type === "play" && frame.source) {
      const audio = new Audio(frame.source);
      audio.volume = 0.55;
      audio.play().catch(() => {});
    }

    if (frame.type === "text") {
      if (!state.simCurrentBuffer) {
        state.simTurnStartedAt = Date.now();
      }
      state.simCurrentBuffer += frame.token || "";
      state.simStreamingText = state.simCurrentBuffer;
      renderTranscript();
      if (frame.last) {
        speakCharacterText(state.simCurrentBuffer);
        state.simCurrentBuffer = "";
        state.simStreamingText = "";
      }
    }
  };

  ws.onclose = () => {
    if (state.simWs === ws) {
      state.simWs = null;
      state.simCurrentBuffer = "";
      state.simStreamingText = "";
      stopMicCapture();
      el.simStatus.textContent = "SIM: IDLE";
      el.btnSimConnect.textContent = "Start Simulator Call";
      el.simPromptInput.disabled = true;
      el.btnSimSend.disabled = true;
      el.btnSimMic.disabled = true;
      el.btnSimInterrupt.disabled = true;
      el.btnSimReconnect.disabled = true;
    }
  };
}

function sendSimulatorPrompt(text, lang) {
  if (!state.simWs || state.simWs.readyState !== WebSocket.OPEN) {
    state.simPendingActions.push(() => sendSimulatorPrompt(text, lang));
    if (!state.simWs || state.simWs.readyState === WebSocket.CLOSED) {
      toggleSimulator(false);
    }
    return;
  }
  state.simCurrentBuffer = "";
  state.simStreamingText = "";
  state.simWs.send(
    JSON.stringify({
      type: "prompt",
      voicePrompt: text,
      lang: lang || el.simLang.value || "en-US",
      last: true,
    }),
  );
}

function sendDtmfDigits(digits) {
  el.dtmfReadout.textContent = `Sent DTMF: ${digits}`;
  if (state.activeWebRtcCall) {
    state.activeWebRtcCall.sendDigits(digits);
    return;
  }
  // If real Twilio WebRTC is configured and user hasn't explicitly opened the
  // local simulator, connect the REAL Twilio ElevenLabs v4 voice call directly
  // (never silently fall back to robotic browser speechSynthesis!).
  if (
    state.bootstrap?.twilio?.webrtcConfigured &&
    (!state.simWs || state.simWs.readyState !== WebSocket.OPEN)
  ) {
    const validExts = ["0", "204", "312", "409", "501"];
    const startExt = validExts.includes(digits) ? digits : "0";
    void startWebRtcCall(startExt);
    return;
  }
  if (!state.simWs || state.simWs.readyState !== WebSocket.OPEN) {
    state.simPendingActions.push(() => sendDtmfDigits(digits));
    if (!state.simWs || state.simWs.readyState === WebSocket.CLOSED) {
      toggleSimulator(false);
    }
    return;
  }
  for (const ch of digits) {
    state.simWs.send(JSON.stringify({ type: "dtmf", digit: ch }));
  }
}

function stopMicCapture() {
  if (state.micRecognition) {
    try {
      state.micRecognition.stop();
    } catch {
      // ignore already-stopped recognition
    }
    state.micRecognition = null;
  }
  state.micListening = false;
  if (el.btnSimMic) {
    el.btnSimMic.classList.remove("btn-mic-active");
    el.btnSimMic.textContent = "🎤 Talk";
  }
}

function toggleMicCapture() {
  if (state.micListening) {
    stopMicCapture();
    return;
  }
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return;

  // If a character is currently speaking, speaking into the mic triggers a real barge-in interrupt!
  if (window.speechSynthesis?.speaking || state.simCurrentBuffer) {
    triggerSimInterrupt();
  }

  const recognition = new SpeechRec();
  recognition.lang = el.simLang.value || state.currentCase?.activeLanguage || "en-US";
  recognition.interimResults = true;
  recognition.continuous = false;
  state.micRecognition = recognition;
  state.micListening = true;
  el.btnSimMic.classList.add("btn-mic-active");
  el.btnSimMic.textContent = "● Listening…";

  recognition.onresult = (event) => {
    let transcript = "";
    let isFinal = false;
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      transcript += event.results[i][0].transcript;
      if (event.results[i].isFinal) isFinal = true;
    }
    el.simPromptInput.value = transcript.trim();
    if (isFinal && transcript.trim()) {
      const spoken = transcript.trim();
      el.simPromptInput.value = "";
      stopMicCapture();
      sendSimulatorPrompt(spoken, recognition.lang);
    }
  };

  recognition.onerror = () => {
    stopMicCapture();
  };

  recognition.onend = () => {
    stopMicCapture();
  };

  recognition.start();
}

function triggerSimInterrupt() {
  if (!state.simWs || state.simWs.readyState !== WebSocket.OPEN) return;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  const partial =
    state.simCurrentBuffer.slice(0, Math.max(12, Math.floor(state.simCurrentBuffer.length / 2))) ||
    "Look, Detective, I swear I never";
  const elapsed = state.simTurnStartedAt ? Date.now() - state.simTurnStartedAt : 420;
  state.simWs.send(
    JSON.stringify({
      type: "interrupt",
      utteranceUntilInterrupt: partial.trim(),
      durationUntilInterruptMs: elapsed,
    }),
  );
  state.simCurrentBuffer = "";
  state.simStreamingText = "";
}

function wireHandlers() {
  el.callerSelect.addEventListener("change", () => {
    void loadCase(el.callerSelect.value);
  });

  el.btnResetCase.addEventListener("click", async () => {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    hangupWebRtcCall();
    if (state.simWs) {
      state.simWs.close();
      state.simWs = null;
    }
    state.simCurrentBuffer = "";
    state.simStreamingText = "";
    setVoiceActivity("", "LINE IDLE — Case reset cleanly");
    const key = state.selectedCallerKey || DEFAULT_CALLER_KEY;
    const res = await fetch(`/api/cases/${encodeURIComponent(key)}/reset`, { method: "POST" });
    state.currentCase = await res.json();
    renderAll();
  });

  el.btnWebRtcCall.addEventListener("click", () => void startWebRtcCall());
  el.btnWebRtcHangup.addEventListener("click", hangupWebRtcCall);

  // Clicking a ▶ Voice button previews the character's ElevenLabs studio voice;
  // clicking anywhere else on the card connects/patches to that extension.
  el.extensionList.addEventListener("click", (evt) => {
    const previewBtn = evt.target.closest("[data-preview-ext]");
    if (previewBtn) {
      evt.stopPropagation();
      const pExt = previewBtn.getAttribute("data-preview-ext");
      if (pExt) toggleVoicePreview(pExt);
      return;
    }
    const card = evt.target.closest("[data-patch-ext]");
    if (!card) return;
    const ext = card.getAttribute("data-patch-ext");
    if (ext) sendDtmfDigits(ext);
  });

  el.dtmfKeypad.addEventListener("click", (evt) => {
    const btn = evt.target.closest("button[data-digit]");
    if (!btn) return;
    const digit = btn.getAttribute("data-digit");
    if (digit) sendDtmfDigits(digit);
  });

  el.btnSimConnect.addEventListener("click", () => toggleSimulator(false));
  el.btnSimMic.addEventListener("click", () => toggleMicCapture());
  el.btnSimInterrupt.addEventListener("click", () => triggerSimInterrupt());

  el.btnSimReconnect.addEventListener("click", () => {
    if (!state.simWs) return;
    const prev = state.simWs;
    state.simWs = null;
    prev.close();
    setTimeout(() => toggleSimulator(true), 200);
  });

  el.simPromptForm.addEventListener("submit", (evt) => {
    evt.preventDefault();
    const text = el.simPromptInput.value.trim();
    if (!text) return;
    el.simPromptInput.value = "";
    sendSimulatorPrompt(text, el.simLang.value);
  });

  el.quickPrompts.addEventListener("click", (evt) => {
    const btn = evt.target.closest("button");
    if (!btn) return;
    const dtmf = btn.getAttribute("data-dtmf");
    if (dtmf) {
      sendDtmfDigits(dtmf);
      return;
    }
    const prompt = btn.getAttribute("data-prompt");
    const lang = btn.getAttribute("data-lang") || "en-US";
    if (prompt) {
      el.simLang.value = lang;
      sendSimulatorPrompt(prompt, lang);
    }
  });

  el.outboundForm.addEventListener("submit", async (evt) => {
    evt.preventDefault();
    el.outboundStatus.textContent = "Placing Twilio outbound informant call…";
    try {
      const res = await fetch("/api/outbound-call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phoneNumber: el.outboundPhone.value.trim(),
          pin: el.outboundPin.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Outbound call failed.");
      }
      el.outboundStatus.textContent = `Ringing your phone now! (CallSid: ${data.callSid})`;
      if (data.callerKey) {
        await loadCase(data.callerKey);
      }
    } catch (err) {
      el.outboundStatus.textContent = err instanceof Error ? err.message : String(err);
    }
  });
}

void init();
