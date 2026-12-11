const DEFAULT_CALLER_KEY = "detective_web";

const state = {
  bootstrap: null,
  selectedCallerKey: DEFAULT_CALLER_KEY,
  currentCase: null,
  telemetry: [],
  // WebRTC Twilio Voice JS SDK state
  twilioDevice: null,
  activeWebRtcCall: null,
  // Local Conversation Relay Protocol Simulator state
  simWs: null,
  simSessionId: null,
  simCurrentBuffer: "",
  simTurnStartedAt: 0,
};

const el = {
  pillPhone: document.getElementById("pill-phone"),
  pillLlm: document.getElementById("pill-llm"),
  pillTts: document.getElementById("pill-tts"),
  pillSse: document.getElementById("pill-sse"),
  callerSelect: document.getElementById("caller-select"),
  btnResetCase: document.getElementById("btn-reset-case"),
  activeLineBadge: document.getElementById("active-line-badge"),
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

async function init() {
  const res = await fetch("/api/bootstrap");
  state.bootstrap = await res.json();

  const b = state.bootstrap;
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

  if (b.twilio.webrtcConfigured && window.Twilio?.Device) {
    el.webrtcStatus.textContent =
      "Ready — click Pick Up WebRTC Receiver to speak live via Twilio Voice JS SDK + Conversation Relay.";
  } else {
    el.btnWebRtcCall.disabled = true;
    el.webrtcStatus.textContent =
      "Add TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, and TWILIO_TWIML_APP_SID to enable browser WebRTC calling—or use the Protocol Simulator on the right for $0.";
  }

  if (!b.allowLocalSimulator) {
    el.simulatorBox.classList.add("hidden");
    el.simStatus.textContent = "SIM: DISABLED";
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

      return `
        <div class="ext-card ${isActive ? "active" : ""}" data-patch-ext="${ch.extension}" title="Click to dial extension ${ch.extension}">
          <div class="lamp"></div>
          <div>
            <div class="ext-title">
              <span>Ext ${ch.extension}</span>
              <span>— ${escapeHtml(ch.name)}</span>
            </div>
            <div class="ext-role">${escapeHtml(ch.role)}</div>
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
  if (turns.length === 0) {
    el.transcriptBox.innerHTML =
      '<div class="empty-note">Dial your Twilio number, pick up the WebRTC receiver, or start the Protocol Simulator on the right.</div>';
    return;
  }

  el.transcriptBox.innerHTML = turns
    .map((t) => {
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
          <div>${escapeHtml(t.content)}</div>
        </div>
      `;
    })
    .join("");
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

// --- Twilio Voice JS SDK WebRTC Calling ---
async function startWebRtcCall() {
  try {
    el.btnWebRtcCall.disabled = true;
    el.webrtcStatus.textContent = "Requesting Twilio Access Token…";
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
      },
    });
    state.activeWebRtcCall = call;

    call.on("accept", () => {
      el.webrtcStatus.textContent = "LIVE CALL CONNECTED via Twilio WebRTC → Conversation Relay!";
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
      if (frame.last) {
        const spoken = state.simCurrentBuffer.replace(/\[[^\]]+\]\s*/g, "").trim();
        if (el.simSpeakAudio.checked && spoken && window.speechSynthesis) {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(spoken);
          utter.lang = state.currentCase?.activeLanguage || "en-US";
          window.speechSynthesis.speak(utter);
        }
        state.simCurrentBuffer = "";
      }
    }
  };

  ws.onclose = () => {
    if (state.simWs === ws) {
      state.simWs = null;
      el.simStatus.textContent = "SIM: IDLE";
      el.btnSimConnect.textContent = "Start Simulator Call";
      el.simPromptInput.disabled = true;
      el.btnSimSend.disabled = true;
      el.btnSimInterrupt.disabled = true;
      el.btnSimReconnect.disabled = true;
    }
  };
}

function sendSimulatorPrompt(text, lang) {
  if (!state.simWs || state.simWs.readyState !== WebSocket.OPEN) {
    toggleSimulator(false);
    setTimeout(() => sendSimulatorPrompt(text, lang), 300);
    return;
  }
  state.simCurrentBuffer = "";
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
  if (!state.simWs || state.simWs.readyState !== WebSocket.OPEN) {
    toggleSimulator(false);
    setTimeout(() => sendDtmfDigits(digits), 300);
    return;
  }
  for (const ch of digits) {
    state.simWs.send(JSON.stringify({ type: "dtmf", digit: ch }));
  }
}

function wireHandlers() {
  el.callerSelect.addEventListener("change", () => {
    void loadCase(el.callerSelect.value);
  });

  el.btnResetCase.addEventListener("click", async () => {
    const key = state.selectedCallerKey || DEFAULT_CALLER_KEY;
    const res = await fetch(`/api/cases/${encodeURIComponent(key)}/reset`, { method: "POST" });
    state.currentCase = await res.json();
    renderAll();
  });

  el.btnWebRtcCall.addEventListener("click", () => void startWebRtcCall());
  el.btnWebRtcHangup.addEventListener("click", hangupWebRtcCall);

  // Clicking an extension card dials that extension via DTMF on the active call/simulator!
  el.extensionList.addEventListener("click", (evt) => {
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

  el.btnSimInterrupt.addEventListener("click", () => {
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
  });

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
