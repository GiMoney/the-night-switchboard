(() => {
  "use strict";

  const OPERATOR_KEY = "operator_web";
  const el = (id) => document.getElementById(id);

  let bootstrap = null;
  let operatorState = null;
  let selectedScenarioId = "meridian";
  let lastDebriefMissionId = null;

  // Twilio WebRTC Voice SDK state
  let twilioDevice = null;
  let activeWebRtcCall = null;
  let micMuted = false;

  // Judge Protocol Simulator WS state (no robotic browser speechSynthesis!)
  let simWs = null;
  let simSessionId = null;
  let simConnected = false;

  // Voice Activity / Equalizer state
  let waveInterval = null;
  let activityMode = "idle"; // idle | agent | client | sfx
  let keypadBuffer = "";
  let keypadClearTimer = null;

  // Studio Voice Audition player
  let auditionAudio = null;
  let activeAuditionSpeaker = null;

  // Telemetry & Countdown clock
  let clockInterval = null;
  let lastPenaltySec = 0;

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function formatClock(totalSec) {
    const clamped = Math.max(0, Math.floor(totalSec));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function computeLiveRemaining(mission) {
    if (!mission) return 240;
    if (mission.remainingSecAtEnd !== null && mission.remainingSecAtEnd !== undefined) {
      return mission.remainingSecAtEnd;
    }
    if (!activeWebRtcCall && !simConnected && mission.stage === "stage1_breaker" && (!operatorState?.transcript || operatorState.transcript.length === 0)) {
      return mission.timeBudgetSec;
    }
    const refMs = mission.endedAtMs || Date.now();
    const elapsed = Math.max(0, Math.floor((refMs - mission.startedAtMs) / 1000));
    return Math.max(0, mission.timeBudgetSec - (mission.penaltySec || 0) - elapsed);
  }

  function showBanner(text, tone = "emerald", autoHideMs = 6000) {
    const banner = el("alertBanner");
    banner.textContent = text;
    banner.className = `alert-banner ${tone}`;
    banner.classList.remove("hidden");
    if (autoHideMs > 0) {
      window.clearTimeout(banner._hideTimer);
      banner._hideTimer = window.setTimeout(() => {
        banner.classList.add("hidden");
      }, autoHideMs);
    }
  }

  // --- Waveform Bars ---
  function initWaveformBars() {
    const container = el("waveformBars");
    container.innerHTML = "";
    for (let i = 0; i < 24; i += 1) {
      const bar = document.createElement("span");
      bar.className = "wave-bar";
      container.appendChild(bar);
    }
    if (waveInterval) clearInterval(waveInterval);
    waveInterval = setInterval(() => {
      const bars = container.querySelectorAll(".wave-bar");
      bars.forEach((bar, idx) => {
        if (activityMode === "idle") {
          const gentle = activeWebRtcCall || simConnected ? 8 + ((idx % 3) * 2) : 6;
          bar.style.height = `${gentle}px`;
        } else {
          const amp = activityMode === "sfx" ? 38 : activityMode === "agent" ? 40 : 32;
          const h = 8 + Math.floor(Math.random() * amp);
          bar.style.height = `${h}px`;
        }
      });
    }, 115);
  }

  function setVoiceActivity(mode, labelText) {
    activityMode = mode;
    const shell = el("waveformShell");
    shell.classList.remove("speaking-agent", "speaking-client", "playing-sfx");
    if (mode === "agent") shell.classList.add("speaking-agent");
    else if (mode === "client") shell.classList.add("speaking-client");
    else if (mode === "sfx") shell.classList.add("playing-sfx");
    if (labelText) el("activityLabel").textContent = labelText;
  }

  // --- Manual Tabs ---
  function selectManualTab(tabKey) {
    document.querySelectorAll(".manual-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabKey);
    });
    document.querySelectorAll(".manual-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `pane-${tabKey}`);
    });
  }

  // --- Render Static Manual Content ---
  function renderManualTables() {
    if (!bootstrap) return;
    const breakerTable = el("breakerTable");
    breakerTable.innerHTML = bootstrap.breakerRules
      .map(
        (r) => `
      <div class="breaker-row">
        <div class="voltage-tag">${escapeHtml(r.voltage)}<small>${escapeHtml(r.pattern)}</small></div>
        <div class="wire-badge ${escapeHtml(r.correctWire)}">CUT ${escapeHtml(r.correctWire)}</div>
        <div class="wire-note">${escapeHtml(r.manualHint)}</div>
      </div>`,
      )
      .join("");

    const cipherGrid = el("cipherGrid");
    cipherGrid.innerHTML = bootstrap.cipherRules
      .map(
        (c) => `
      <div class="cipher-card">
        <div class="cipher-card-head">
          <span class="cipher-card-title">${escapeHtml(c.title)}</span>
          <span class="cipher-example">${escapeHtml(c.exampleIn)} → ${escapeHtml(c.exampleOut)}</span>
        </div>
        <p class="cipher-formula">${escapeHtml(c.formula)}</p>
      </div>`,
      )
      .join("");
  }

  function renderMissionSelector() {
    if (!bootstrap) return;
    const container = el("missionSelector");
    container.innerHTML = bootstrap.scenarios
      .map(
        (s) => `
      <button class="mission-pill ${s.id === selectedScenarioId ? "active" : ""}" data-scenario="${escapeHtml(s.id)}" type="button">
        <span class="mission-pill-code">${escapeHtml(s.code)} · ${escapeHtml(s.hazard)}</span>
        <span class="mission-pill-title">${escapeHtml(s.title)}</span>
        <span class="mission-pill-sub">${escapeHtml(s.survivorName)} (${escapeHtml(s.survivorRole)})</span>
      </button>`,
      )
      .join("");

    container.querySelectorAll(".mission-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const scenarioId = btn.dataset.scenario;
        if (scenarioId) void switchScenario(scenarioId);
      });
    });
  }

  function renderAuditionButtons() {
    if (!bootstrap) return;
    const wrap = el("auditionButtons");
    wrap.innerHTML = bootstrap.voiceCast
      .map((v) => {
        const shortName = v.name.split(" ")[0];
        const tag = v.ttsLanguage === "en-GB" ? "UK" : v.ttsLanguage === "fr-FR" ? "FR" : "US";
        return `<button class="audition-btn" data-speaker="${escapeHtml(v.speakerId)}" data-url="${escapeHtml(v.previewUrl)}" type="button" title="${escapeHtml(v.actorLabel)} — ${escapeHtml(v.vibe)}">▶ ${escapeHtml(shortName)} (${tag})</button>`;
      })
      .join("");

    wrap.querySelectorAll(".audition-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        toggleAudition(btn.dataset.speaker, btn.dataset.url);
      });
    });
  }

  function stopAudition() {
    if (auditionAudio) {
      auditionAudio.pause();
      auditionAudio.currentTime = 0;
      auditionAudio = null;
    }
    activeAuditionSpeaker = null;
    document.querySelectorAll(".audition-btn").forEach((b) => b.classList.remove("playing"));
  }

  function toggleAudition(speakerId, url) {
    if (activeAuditionSpeaker === speakerId) {
      stopAudition();
      return;
    }
    stopAudition();
    if (!url) return;
    activeAuditionSpeaker = speakerId;
    const btn = document.querySelector(`.audition-btn[data-speaker="${speakerId}"]`);
    if (btn) btn.classList.add("playing");

    auditionAudio = new Audio(url);
    auditionAudio.volume = 0.9;
    auditionAudio.addEventListener("ended", stopAudition);
    auditionAudio.addEventListener("error", stopAudition);
    void auditionAudio.play().catch(stopAudition);
  }

  function formatTranscriptContent(raw) {
    const escaped = escapeHtml(raw);
    return escaped.replace(
      /\[([a-z,\s-]+)\]/gi,
      (_m, cue) => `<span class="cue-tag">${cue}</span>`,
    );
  }

  function renderOperatorState(state) {
    operatorState = state;
    const m = state.activeMission;
    if (!m || !bootstrap) return;

    selectedScenarioId = m.scenarioId;
    renderMissionSelector();

    const scenario = bootstrap.scenarios.find((s) => s.id === m.scenarioId) || bootstrap.scenarios[0];
    const speaker = bootstrap.voiceCast.find((v) => v.speakerId === m.activeSpeaker) || bootstrap.voiceCast[0];

    // Visual theme state
    document.body.classList.remove(
      "state-standby",
      "state-live",
      "state-hijacked",
      "state-french",
      "state-escaped",
    );
    if (m.stage === "stage2_hijack") {
      document.body.classList.add("state-hijacked");
    } else if (m.stage === "stage3_airlock") {
      document.body.classList.add("state-french", "state-live");
    } else if (m.stage === "escaped") {
      document.body.classList.add("state-escaped");
    } else if (activeWebRtcCall || simConnected) {
      document.body.classList.add("state-live");
    } else {
      document.body.classList.add("state-standby");
    }

    // Header & Carrier
    el("seedCodeDisplay").textContent = m.seedCode;
    el("sectorTag").textContent =
      m.stage === "stage2_hijack"
        ? "⚠ CARRIER HIJACKED · PRESS * TO JAM"
        : m.stage === "stage3_airlock"
          ? "FR-AUX · SCHNEIDER VOICEPRINT LOCK"
          : `${scenario.code} · ${scenario.hazard.toUpperCase()}`;

    el("activeSpeakerName").textContent = speaker.name;
    el("activeSpeakerRole").textContent = speaker.role;
    el("activeLangChip").textContent = m.activeLanguage;
    el("activeActorChip").textContent = speaker.actorLabel;

    const carrierPill = el("carrierPill");
    if (m.stage === "stage2_hijack") {
      carrierPill.textContent = "⚠ HIJACKED · DIRECTOR VANCE (en-GB)";
    } else if (m.stage === "stage3_airlock") {
      carrierPill.textContent = "FR-AUX · COLETTE (fr-FR)";
    } else if (m.stage === "escaped") {
      carrierPill.textContent = `ESCAPED · RANK ${m.rank || "A"}`;
    } else if (m.stage === "failed") {
      carrierPill.textContent = "SIGNAL LOST · 00:00";
    } else if (activeWebRtcCall || simConnected) {
      carrierPill.textContent = `LIVE · ${speaker.name.toUpperCase()}`;
    } else {
      carrierPill.textContent = "STANDBY · READY";
    }

    // Penalty flash
    if ((m.penaltySec || 0) > lastPenaltySec) {
      const flash = el("penaltyFlash");
      flash.classList.remove("hidden");
      window.clearTimeout(flash._t);
      flash._t = window.setTimeout(() => flash.classList.add("hidden"), 2400);
    }
    lastPenaltySec = m.penaltySec || 0;

    // Vitals
    el("panicValue").textContent = `${m.panic}%`;
    el("panicFill").style.width = `${m.panic}%`;
    el("bargeInCount").textContent = String(m.bargeInSaves || 0);
    el("mistakeCount").textContent = String(m.mistakes || 0);

    // Stage stepper + auto-tab switch
    const steps = el("stageStepper").querySelectorAll(".step-pill");
    steps.forEach((stepEl) => {
      const n = Number(stepEl.dataset.step);
      stepEl.classList.remove("active", "done");
      if (n === 1) {
        if (m.stage1.solved) stepEl.classList.add("done");
        else stepEl.classList.add("active");
      } else if (n === 2) {
        if (m.stage2.solved) stepEl.classList.add("done");
        else if (m.stage === "stage2_door") stepEl.classList.add("active");
      } else if (n === 3) {
        if (m.stage3.solved) stepEl.classList.add("done");
        else if (m.stage === "stage2_hijack" || m.stage === "stage3_airlock") {
          stepEl.classList.add("active");
        }
      }
    });

    if (m.stage === "stage1_breaker") {
      selectManualTab("stage1");
    } else if (m.stage === "stage2_door") {
      selectManualTab("stage2");
    } else if (m.stage === "stage2_hijack" || m.stage === "stage3_airlock") {
      selectManualTab("stage3");
    }

    // Dynamic Stage 3 French passphrase on the manual
    el("frenchPassphrase").textContent = m.stage3.passphrase;
    el("frenchPhonetic").textContent = m.stage3.phonetic;
    el("frenchMeaning").textContent = m.stage3.meaning;

    // Keypad contextual hint
    if (m.stage === "stage2_hijack") {
      el("keypadHint").innerHTML =
        `<strong style="color:#fca5a5">SMASH [ * ] RIGHT NOW</strong> to jam Director Vance and route to the French Airlock!`;
    } else if (m.stage === "stage3_airlock") {
      el("keypadHint").innerHTML =
        `Speak <strong>${escapeHtml(m.stage3.passphrase)}</strong> (${escapeHtml(m.stage3.phonetic)}) aloud — or dial <strong>*9#</strong>!`;
    } else if (m.stage === "stage2_door") {
      el("keypadHint").innerHTML =
        `Punch the <strong>3 transformed cipher digits + #</strong> (or read them aloud)!`;
    } else {
      el("keypadHint").innerHTML =
        `Stage 1 is voice-only! Interrupt &amp; call out the safe wire color (Red, Cobalt, or Amber).`;
    }

    // Operator persistent SQLite record
    el("operatorIdLabel").textContent = state.displayLabel;
    el("statRescues").textContent = String(state.rescuesCompleted || 0);
    el("statStreak").textContent = String(state.currentStreak || 0);
    el("statBest").textContent =
      state.bestRemainingSec > 0 ? formatClock(state.bestRemainingSec) : "--";

    // Live Radio Transcript
    const log = el("transcriptLog");
    if (!state.transcript || state.transcript.length === 0) {
      log.innerHTML = `
        <div class="empty-log">
          <strong>You have the manual. ${escapeHtml(scenario.survivorName)} has the eyes.</strong>
          <p>
            Click <strong>ANSWER INCOMING SIGNAL</strong> to open a real Twilio Conversation
            Relay call. Listen for the voltage reading, interrupt before they cut the wrong
            wire, punch the Sector cipher on your keypad, jam Director Vance, and speak French
            to unseal the airlock.
          </p>
        </div>`;
    } else {
      log.innerHTML = state.transcript
        .map((t) => {
          const isUser = t.role === "user";
          const speakerClass = isUser ? "user" : `speaker-${escapeHtml(t.speakerId)}`;
          const label = isUser
            ? "YOU · OPERATOR"
            : `${t.speakerName.toUpperCase()} · ${t.language || "en-US"}`;
          return `
            <div class="turn-bubble ${speakerClass}">
              <div class="turn-meta">
                <span>${escapeHtml(label)}</span>
                <span>${t.interrupted ? "INTERRUPTED" : ""}</span>
              </div>
              <div>${formatTranscriptContent(t.content)}</div>
            </div>`;
        })
        .join("");
      log.scrollTop = log.scrollHeight;
    }

    // Victory / Failure Modal
    if (
      (m.stage === "escaped" || m.stage === "failed") &&
      lastDebriefMissionId !== m.missionId
    ) {
      lastDebriefMissionId = m.missionId;
      openDebriefModal(m, scenario);
    }

    updateCountdownClock();
  }

  function renderLeaderboard(entries) {
    const list = el("leaderboardList");
    if (!entries || entries.length === 0) {
      list.innerHTML = `<div class="muted small">No escapes logged yet — be the first S-Rank operator.</div>`;
      return;
    }
    list.innerHTML = entries
      .slice(0, 5)
      .map(
        (e) => `
      <div class="lb-row">
        <span class="lb-rank ${escapeHtml(e.rank)}">${escapeHtml(e.rank)}</span>
        <span>${escapeHtml(e.survivorName)} · ${escapeHtml(e.displayLabel)}</span>
        <span class="accent-emerald">${formatClock(e.remainingSec)} left</span>
        <span class="muted">${e.bargeInSaves ? `⚡${e.bargeInSaves}` : ""}</span>
      </div>`,
      )
      .join("");
  }

  function openDebriefModal(mission, scenario) {
    const modal = el("debriefModal");
    const card = modal.querySelector(".debrief-card");
    const escaped = mission.stage === "escaped";
    card.classList.toggle("failed", !escaped);
    el("debriefTag").textContent = escaped ? "EXTRACTION CONFIRMED" : "CARRIER TERMINATED";
    el("debriefRank").textContent = mission.rank || (escaped ? "A" : "F");
    el("debriefTitle").textContent = escaped
      ? `${scenario.survivorName.toUpperCase()} ESCAPED`
      : "LOCKDOWN SEALED";
    el("debriefSummary").textContent = escaped
      ? `You guided ${scenario.survivorName} out of ${scenario.title} through live barge-in, DTMF override, Director Vance's hijack, and Colette's French voiceprint lock.`
      : `The countdown reached zero in ${scenario.title}. Every call generates fresh procedural codes — jump straight back in!`;
    el("debriefTime").textContent = formatClock(mission.remainingSecAtEnd ?? 0);
    el("debriefBarge").textContent = String(mission.bargeInSaves || 0);
    el("debriefMistakes").textContent = String(mission.mistakes || 0);
    el("debriefSeed").textContent = mission.seedCode;
    modal.classList.remove("hidden");
  }

  function updateCountdownClock() {
    if (!operatorState?.activeMission) return;
    const sec = computeLiveRemaining(operatorState.activeMission);
    el("countdownClock").textContent = formatClock(sec);
    const box = el("clockBox");
    box.classList.toggle("warn", sec <= 90 && sec > 45);
    box.classList.toggle("danger", sec <= 45);
  }

  // --- Telemetry Feed (Inside Collapsible Judge Drawer) ---
  function prependTelemetry(ev) {
    const list = el("telemetryList");
    const div = document.createElement("div");
    div.className = `tele-item kind-${ev.kind}`;
    const lat = ev.latencyMs ? ` (${ev.latencyMs}ms)` : "";
    div.innerHTML = `<span class="tele-kind">${escapeHtml(ev.kind.toUpperCase())}</span>${escapeHtml(ev.summary)}${escapeHtml(lat)}`;
    list.prepend(div);
    while (list.children.length > 50) {
      list.removeChild(list.lastChild);
    }

    if (ev.latencyMs) {
      el("latencyBadge").textContent = `LLM ${ev.latencyMs}ms`;
    }

    if (ev.kind === "barge_in_save") {
      showBanner(`⚡ ${ev.summary}`, "emerald", 7000);
    } else if (ev.kind === "hijack") {
      showBanner(`⚠ ${ev.summary}`, "crimson", 9000);
    } else if (ev.kind === "stage_cleared") {
      showBanner(`✓ ${ev.summary}`, "emerald", 5500);
    } else if (ev.kind === "twilio_info" && ev.meta?.name) {
      const name = ev.meta.name;
      const val = ev.meta.value;
      if (name === "agentSpeaking") {
        if (val === "on") {
          const sp = operatorState?.activeMission?.activeSpeaker || "maya";
          const who = bootstrap?.voiceCast?.find((v) => v.speakerId === sp)?.name || "Voice";
          setVoiceActivity("agent", `SPEAKING · ${who.toUpperCase()} (ELEVENLABS v4)`);
        } else {
          setVoiceActivity("idle", "LISTENING · SPEAK OR USE DTMF KEYPAD");
        }
      } else if (name === "clientSpeaking") {
        if (val === "on") {
          setVoiceActivity("client", "YOU ARE SPEAKING (DEEPGRAM NOVA-3)");
        } else {
          setVoiceActivity("idle", "LISTENING · SPEAK OR USE DTMF KEYPAD");
        }
      } else if (name === "mediaPlaying") {
        if (val === "on") {
          setVoiceActivity("sfx", "PLAYING TACTICAL AUDIO SFX");
        } else {
          setVoiceActivity("idle", "LISTENING · SPEAK OR USE DTMF KEYPAD");
        }
      }
    }
  }

  // --- Primary Call Flow (Real Twilio WebRTC -> ElevenLabs v4 Conversation Relay!) ---
  function updateCallButtonsUI() {
    const primary = el("primaryCallBtn");
    const label = el("primaryCallLabel");
    const muteBtn = el("muteMicBtn");

    if (activeWebRtcCall) {
      primary.classList.add("hangup");
      label.textContent = "END EMERGENCY CALL";
      muteBtn.classList.remove("hidden");
      el("callModeLabel").textContent = "Twilio WebRTC · ElevenLabs v4";
    } else if (simConnected) {
      primary.classList.remove("hangup");
      label.textContent = "SWITCH TO LIVE WEBRTC VOICE";
      muteBtn.classList.add("hidden");
      el("callModeLabel").textContent = "Judge Text Simulator";
    } else {
      primary.classList.remove("hangup");
      label.textContent = "ANSWER INCOMING SIGNAL";
      muteBtn.classList.add("hidden");
      el("callModeLabel").textContent = bootstrap?.twilio?.webrtcConfigured
        ? "Twilio WebRTC Ready"
        : "Simulator Mode";
    }
  }

  async function togglePrimaryCall() {
    stopAudition();
    if (activeWebRtcCall) {
      activeWebRtcCall.disconnect();
      return;
    }

    if (!bootstrap?.twilio?.webrtcConfigured || typeof window.Twilio?.Device !== "function") {
      showBanner(
        "Twilio WebRTC is not configured on this server — opening Judge Text Simulator.",
        "amber",
      );
      el("judgeDrawer").classList.remove("hidden");
      connectSimulator();
      return;
    }

    if (simConnected) disconnectSimulator();

    try {
      setVoiceActivity("sfx", "CONNECTING TWILIO CONVERSATION RELAY...");
      el("primaryCallLabel").textContent = "CONNECTING...";

      const res = await fetch("/api/voice-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identity: OPERATOR_KEY }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to fetch Voice token.");

      if (!twilioDevice) {
        twilioDevice = new window.Twilio.Device(data.token, {
          codecPreferences: ["opus", "pcmu"],
          logLevel: 2,
        });
      } else {
        twilioDevice.updateToken(data.token);
      }

      const call = await twilioDevice.connect({
        params: {
          callerKey: OPERATOR_KEY,
          entryMode: "webrtc",
          scenarioId: selectedScenarioId,
        },
      });
      activeWebRtcCall = call;
      micMuted = false;
      el("muteMicBtn").textContent = "Mute Mic";
      updateCallButtonsUI();

      call.on("accept", () => {
        setVoiceActivity("agent", "CONNECTED · ELEVENLABS v4 VOICE LIVE");
        showBanner("◉ LIVE TWILIO CALL CONNECTED — Listen closely & check your manual!", "emerald", 5000);
        if (operatorState) renderOperatorState(operatorState);
      });

      call.on("disconnect", () => {
        activeWebRtcCall = null;
        micMuted = false;
        setVoiceActivity("idle", "CALL ENDED · CLICK ANSWER FOR A NEW PROCEDURAL SIGNAL");
        updateCallButtonsUI();
        if (operatorState) renderOperatorState(operatorState);
      });

      call.on("error", (err) => {
        activeWebRtcCall = null;
        setVoiceActivity("idle", "SIGNAL ERROR — TRY RECONNECTING");
        showBanner(`Twilio WebRTC error: ${err?.message || err}`, "crimson", 7000);
        updateCallButtonsUI();
      });
    } catch (err) {
      setVoiceActivity("idle", "UNABLE TO CONNECT VOICE CHANNEL");
      showBanner(err instanceof Error ? err.message : String(err), "crimson", 7000);
      updateCallButtonsUI();
    }
  }

  function toggleMute() {
    if (!activeWebRtcCall) return;
    micMuted = !micMuted;
    activeWebRtcCall.mute(micMuted);
    el("muteMicBtn").textContent = micMuted ? "Unmute Mic" : "Mute Mic";
  }

  // --- DTMF Keypad ---
  function sendKeypadDigit(digit) {
    // Tactile LCD readout
    if (digit === "#" || digit === "*") {
      keypadBuffer = digit === "*" ? "* JAM" : `${keypadBuffer}#`;
    } else {
      keypadBuffer = `${keypadBuffer}${digit}`.slice(-4);
    }
    el("keypadLcd").textContent = keypadBuffer || "READY";
    window.clearTimeout(keypadClearTimer);
    keypadClearTimer = window.setTimeout(() => {
      keypadBuffer = "";
      el("keypadLcd").textContent = "READY";
    }, 2400);

    if (activeWebRtcCall) {
      activeWebRtcCall.sendDigits(digit);
      return;
    }
    if (simConnected && simWs && simWs.readyState === WebSocket.OPEN) {
      simWs.send(JSON.stringify({ type: "dtmf", digit }));
      return;
    }
    showBanner("Answer the incoming call first to transmit live DTMF tones!", "amber", 3500);
  }

  // --- Mission Switching & Fresh Procedural Seed ---
  async function switchScenario(scenarioId) {
    selectedScenarioId = scenarioId;
    if (activeWebRtcCall) {
      activeWebRtcCall.disconnect();
    }
    if (simConnected) {
      disconnectSimulator();
    }
    el("debriefModal").classList.add("hidden");
    const res = await fetch("/api/mission/new", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callerKey: OPERATOR_KEY, scenarioId }),
    });
    const data = await res.json();
    if (data.operatorState) {
      lastDebriefMissionId = null;
      renderOperatorState(data.operatorState);
      showBanner(
        `Loaded fresh procedural mission: ${data.operatorState.activeMission.seedCode}. Click ANSWER INCOMING SIGNAL!`,
        "emerald",
        4000,
      );
    }
  }

  // --- Judge Drawer: Protocol Simulator (Clean JSON, zero robotic browser TTS!) ---
  function connectSimulator(isReconnect = false) {
    if (simWs && simWs.readyState === WebSocket.OPEN) {
      simWs.close();
    }
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/simulator`);
    simWs = ws;
    if (!isReconnect || !simSessionId) {
      simSessionId = `sim_${Date.now()}`;
    }

    ws.addEventListener("open", () => {
      simConnected = true;
      el("simConnectBtn").textContent = "Disconnect Simulator";
      el("simTextInput").disabled = false;
      el("simSendBtn").disabled = false;
      el("simInterruptBtn").disabled = false;
      el("simReconnectBtn").disabled = false;
      updateCallButtonsUI();

      ws.send(
        JSON.stringify({
          type: "setup",
          sessionId: simSessionId,
          callSid: `CA_SIM_${Date.now()}`,
          from: OPERATOR_KEY,
          to: "+10000000000",
          direction: "inbound",
          connectionType: isReconnect ? "reconnect" : "initial",
          reconnectAttempt: isReconnect ? 1 : 0,
          customParameters: {
            callerKey: OPERATOR_KEY,
            entryMode: "simulator",
            scenarioId: selectedScenarioId,
          },
        }),
      );
    });

    ws.addEventListener("message", (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === "play" && msg.source) {
        setVoiceActivity("sfx", "PLAYING SFX");
        const sfx = new Audio(msg.source);
        sfx.volume = 0.7;
        void sfx.play().catch(() => {});
        setTimeout(() => setVoiceActivity("idle", "SIMULATOR LIVE"), 1100);
      } else if (msg.type === "text" && msg.last) {
        setVoiceActivity("idle", "SIMULATOR LIVE · TYPE COMMAND OR PRESS KEYPAD");
      }
    });

    ws.addEventListener("close", () => {
      simConnected = false;
      el("simConnectBtn").textContent = "Connect Text Simulator";
      el("simTextInput").disabled = true;
      el("simSendBtn").disabled = true;
      el("simInterruptBtn").disabled = true;
      el("simReconnectBtn").disabled = true;
      updateCallButtonsUI();
    });
  }

  function disconnectSimulator() {
    if (simWs) {
      simWs.close();
      simWs = null;
    }
    simConnected = false;
    updateCallButtonsUI();
  }

  // --- Judge Drawer: Outbound PSTN Call ---
  async function triggerOutbound() {
    const to = el("outboundPhoneInput").value.trim();
    const pin = el("outboundPinInput").value.trim();
    const status = el("outboundStatus");
    if (!to) {
      status.textContent = "Enter an E.164 phone number (e.g. +14155550199).";
      return;
    }
    status.textContent = "Placing Twilio outbound emergency call...";
    try {
      const res = await fetch("/api/outbound-call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ to, pin, scenarioId: selectedScenarioId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Outbound call failed.");
      status.textContent = `Ringing! CallSid ${data.callSid} (${data.remainingToday} left today)`;
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  // --- SSE Real-Time Subscription ---
  function connectSse() {
    const es = new EventSource(`/api/events?callerKey=${encodeURIComponent(OPERATOR_KEY)}`);
    es.addEventListener("hello", () => {
      el("sseStatusLabel").textContent = "SSE: Live";
    });
    es.addEventListener("operator_state", (evt) => {
      try {
        const next = JSON.parse(evt.data);
        renderOperatorState(next);
      } catch {
        // ignore
      }
    });
    es.addEventListener("leaderboard", (evt) => {
      try {
        renderLeaderboard(JSON.parse(evt.data));
      } catch {
        // ignore
      }
    });
    es.addEventListener("telemetry", (evt) => {
      try {
        prependTelemetry(JSON.parse(evt.data));
      } catch {
        // ignore
      }
    });
    es.onerror = () => {
      el("sseStatusLabel").textContent = "SSE: Reconnecting...";
    };
  }

  // --- Wire UI Controls ---
  function bindEvents() {
    el("primaryCallBtn").addEventListener("click", () => void togglePrimaryCall());
    el("muteMicBtn").addEventListener("click", toggleMute);
    el("newSeedBtn").addEventListener("click", () => void switchScenario(selectedScenarioId));

    document.querySelectorAll(".manual-tab").forEach((btn) => {
      btn.addEventListener("click", () => selectManualTab(btn.dataset.tab));
    });

    el("keypadGrid").querySelectorAll(".dtmf-key").forEach((btn) => {
      btn.addEventListener("click", () => sendKeypadDigit(btn.dataset.digit));
    });

    // Keyboard shortcuts for DTMF when not typing in an input
    window.addEventListener("keydown", (evt) => {
      if (evt.target && ["INPUT", "TEXTAREA"].includes(evt.target.tagName)) return;
      if (/^[0-9*#]$/.test(evt.key) && (activeWebRtcCall || simConnected)) {
        sendKeypadDigit(evt.key);
      }
    });

    el("openJudgeDrawerBtn").addEventListener("click", () => {
      el("judgeDrawer").classList.remove("hidden");
    });
    el("closeJudgeDrawerBtn").addEventListener("click", () => {
      el("judgeDrawer").classList.add("hidden");
    });

    el("closeDebriefBtn").addEventListener("click", () => {
      el("debriefModal").classList.add("hidden");
    });
    el("nextMissionBtn").addEventListener("click", () => {
      const order = ["meridian", "metro", "beacon"];
      const next = order[(order.indexOf(selectedScenarioId) + 1) % order.length];
      void switchScenario(next);
    });

    el("outboundCallBtn").addEventListener("click", () => void triggerOutbound());

    el("simConnectBtn").addEventListener("click", () => {
      if (simConnected) disconnectSimulator();
      else connectSimulator(false);
    });

    el("simInterruptBtn").addEventListener("click", () => {
      if (!simConnected || !simWs) return;
      simWs.send(
        JSON.stringify({
          type: "interrupt",
          utteranceUntilInterrupt: "I'm grabbing the wrong wire",
          durationUntilInterruptMs: 920,
        }),
      );
    });

    el("simReconnectBtn").addEventListener("click", () => {
      if (!simSessionId) return;
      connectSimulator(true);
    });

    el("simForm").addEventListener("submit", (evt) => {
      evt.preventDefault();
      const input = el("simTextInput");
      const text = input.value.trim();
      if (!text || !simConnected || !simWs) return;
      simWs.send(
        JSON.stringify({
          type: "prompt",
          voicePrompt: text,
          lang: operatorState?.activeMission?.activeLanguage || "en-US",
          last: true,
        }),
      );
      input.value = "";
    });

    el("wipeOperatorBtn").addEventListener("click", async () => {
      const res = await fetch("/api/mission/wipe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callerKey: OPERATOR_KEY }),
      });
      const data = await res.json();
      if (data.operatorState) {
        lastDebriefMissionId = null;
        renderOperatorState(data.operatorState);
        showBanner("Operator stats reset cleanly.", "amber", 3000);
      }
    });
  }

  async function init() {
    initWaveformBars();
    bindEvents();

    const res = await fetch(`/api/bootstrap?callerKey=${encodeURIComponent(OPERATOR_KEY)}`);
    bootstrap = await res.json();

    renderManualTables();
    renderAuditionButtons();
    renderOperatorState(bootstrap.operatorState);
    renderLeaderboard(bootstrap.leaderboard);
    updateCallButtonsUI();

    // Populate Judge Tools stack summary
    const pills = [
      `LLM: ${bootstrap.llm.provider} (${bootstrap.llm.model})`,
      `TTS: ${bootstrap.ttsProvider} v4`,
      `STT: Deepgram nova-3-general (multi)`,
      `WebRTC: ${bootstrap.twilio.webrtcConfigured ? "LIVE" : "Off"}`,
      `PSTN: ${bootstrap.twilio.pstnConfigured ? "LIVE" : "WebRTC Mode"}`,
    ];
    el("stackPills").innerHTML = pills
      .map((p) => `<span class="stack-pill">${escapeHtml(p)}</span>`)
      .join("");

    el("pstnPhoneLine").textContent = bootstrap.twilio.phoneNumber
      ? `Dial-in PSTN Phone Number: ${bootstrap.twilio.phoneNumber}`
      : "Browser WebRTC Voice SDK is live right now (add TWILIO_PHONE_NUMBER for direct PSTN dial-in).";

    if (bootstrap.outboundPinRequired) {
      el("outboundPinInput").classList.remove("hidden");
    }

    (bootstrap.recentTelemetry || []).forEach((ev) => prependTelemetry(ev));

    connectSse();
    clockInterval = setInterval(updateCountdownClock, 250);
  }

  void init().catch((err) => {
    showBanner(`Failed to initialize DEAD SIGNAL terminal: ${err.message}`, "crimson", 0);
  });
})();
