(() => {
  "use strict";

  function getOrCreateOperatorKey() {
    const storageKey = "deadsignal_operator_key_v1";
    try {
      const existing = window.localStorage.getItem(storageKey);
      if (existing && /^[a-zA-Z0-9_-]{6,48}$/.test(existing)) return existing;
      const rand =
        window.crypto && typeof window.crypto.randomUUID === "function"
          ? window.crypto.randomUUID().replace(/-/g, "").slice(0, 10)
          : Math.random().toString(36).slice(2, 12);
      const created = `op_${rand}`;
      window.localStorage.setItem(storageKey, created);
      return created;
    } catch {
      return `op_${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  const OPERATOR_KEY = getOrCreateOperatorKey();
  const el = (id) => document.getElementById(id);

  let bootstrap = null;
  let operatorState = null;
  let selectedScenarioId = "meridian";
  let lastDebriefMissionId = null;
  let guideManuallyDismissed = false;

  // Twilio WebRTC Voice SDK state
  let twilioDevice = null;
  let activeWebRtcCall = null;
  let isConnectingCall = false;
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
      const active = btn.dataset.tab === tabKey;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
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
      <div class="breaker-row" data-voltage="${escapeHtml(r.voltage)}" data-pattern="${escapeHtml(r.pattern)}" data-wire="${escapeHtml(r.correctWire)}" title="Speak this color into your mic during Stage 1">
        <div class="voltage-tag">${escapeHtml(r.voltage)}<small>${escapeHtml(r.pattern)}</small></div>
        <div class="wire-badge ${escapeHtml(r.correctWire)}">CUT ${escapeHtml(r.correctWire)}</div>
        <div class="wire-note">${escapeHtml(r.manualHint)}</div>
      </div>`,
      )
      .join("");

    breakerTable.querySelectorAll(".breaker-row").forEach((row) => {
      row.addEventListener("click", () => {
        const wire = (row.dataset.wire || "").toUpperCase();
        showBanner(
          `🎙️ Voice command! Speak into your mic: "Cut ${wire}!"`,
          "amber",
          4500,
        );
      });
    });

    const cipherGrid = el("cipherGrid");
    cipherGrid.innerHTML = bootstrap.cipherRules
      .map(
        (c) => `
      <div class="cipher-card" data-sector="${escapeHtml(c.sector)}">
        <div class="cipher-card-head">
          <span class="cipher-card-title">${escapeHtml(c.title)}</span>
          <span class="cipher-example">${escapeHtml(c.exampleIn)} → ${escapeHtml(c.exampleOut)}</span>
        </div>
        <p class="cipher-formula">${escapeHtml(c.formula)}</p>
      </div>`,
      )
      .join("");
  }

  function setGuideVisible(visible) {
    el("quickGuide").classList.toggle("hidden", !visible);
    el("toggleGuideBtn").textContent = visible ? "✕ Hide Guide" : "? How to Play";
  }

  function updateGuidanceAndSpotlights(state, scenario) {
    const m = state.activeMission;
    const isLive = Boolean(activeWebRtcCall || simConnected);
    const survivorFirst = scenario.survivorName.split(" ")[0];

    const objBar = el("objectiveBar");
    const modePill = el("objectiveModePill");
    const headline = el("objectiveHeadline");
    const detail = el("objectiveDetail");

    const manualPanel = el("manualPanel");
    const manualTag = el("manualSpotlightTag");
    const keypadCard = el("keypadCard");
    const keypadTag = el("keypadSpotlightTag");
    const overrideCard = el("overrideCard");
    const overrideTag = el("overrideSpotlightTag");
    const primaryBtn = el("primaryCallBtn");
    const poundBtn = el("poundKeyBtn");
    const heard1 = el("heardStage1Chip");
    const heard2 = el("heardStage2Chip");

    // Reset all spotlight & dim states cleanly
    objBar.className = "objective-bar";
    [manualPanel, keypadCard, overrideCard].forEach((node) => {
      node.classList.remove(
        "spotlight-emerald",
        "spotlight-amber",
        "spotlight-crimson",
        "spotlight-cyan",
        "dimmed-panel",
      );
    });
    [manualTag, keypadTag, overrideTag].forEach((tag) => tag.classList.add("hidden"));
    primaryBtn.classList.remove("beacon-start");
    poundBtn.classList.remove("pulse-pound");
    heard1.classList.add("hidden");
    heard2.classList.add("hidden");

    document.querySelectorAll(".breaker-row").forEach((r) => {
      r.classList.remove("row-match", "row-dim");
    });
    document.querySelectorAll(".cipher-card").forEach((c) => {
      c.classList.remove("card-match", "card-dim");
    });

    // Auto-collapse the 3-step intro guide once the call is live so the game fills the screen
    if (isLive) {
      setGuideVisible(false);
    } else if (!guideManuallyDismissed && m.stage === "stage1_breaker" && (!state.transcript || state.transcript.length === 0)) {
      setGuideVisible(true);
    }

    // 0. STANDBY (before call connects)
    if (!isLive && m.stage !== "escaped" && m.stage !== "failed") {
      objBar.classList.add("mode-standby");
      modePill.textContent = "👆 STEP 1 · PICK UP";
      headline.textContent = `Click the glowing ANSWER INCOMING SIGNAL button to pick up ${survivorFirst}'s distress call.`;
      detail.textContent =
        "Your mic connects directly to Twilio + ElevenLabs v4. The screen will highlight exactly where to look at every step.";
      primaryBtn.classList.add("beacon-start");
      keypadCard.classList.add("dimmed-panel");
      manualPanel.classList.add("dimmed-panel");
      return;
    }

    // 1. STAGE 1: BREAKER BOX (VOICE ONLY)
    if (m.stage === "stage1_breaker") {
      objBar.classList.add("mode-stage1");
      modePill.textContent = "🎙️ STAGE 1/3 · SPEAK";
      const hasHeard = Boolean(state.transcript && state.transcript.length > 0);
      if (hasHeard) {
        heard1.innerHTML = `<span>🎙️ HEARD FROM ${escapeHtml(survivorFirst.toUpperCase())}: <strong>${escapeHtml(m.stage1.voltage)} · ${escapeHtml(m.stage1.pattern)}</strong></span><span>Match glowing row → SPEAK color!</span>`;
        heard1.classList.remove("hidden");

        document.querySelectorAll(".breaker-row").forEach((row) => {
          const matched =
            row.dataset.voltage === m.stage1.voltage &&
            row.dataset.pattern === m.stage1.pattern;
          row.classList.add(matched ? "row-match" : "row-dim");
        });
      }

      if (!m.stage1.bargeInSaved) {
        headline.textContent = `Interrupt ${survivorFirst} ("WAIT—STOP!"), then look at the glowing row on the right and say "Cut [COLOR]".`;
        detail.textContent =
          "Speak naturally into your mic — you don't need the keypad yet.";
      } else {
        headline.textContent = `⚡ Barge-In Save! Now read the glowing Breaker row on the right and say "Cut [COLOR]" into your mic.`;
        detail.textContent = `Matched reading: ${m.stage1.voltage} · ${m.stage1.pattern}.`;
      }

      manualPanel.classList.add("spotlight-amber");
      manualTag.textContent = "👀 LOOK HERE · SPEAK WIRE COLOR";
      manualTag.classList.remove("hidden");
      keypadCard.classList.add("dimmed-panel");
      return;
    }

    // 2. STAGE 2: BLAST DOOR CIPHER (MANUAL + KEYPAD)
    if (m.stage === "stage2_door") {
      objBar.classList.add("mode-stage2");
      modePill.textContent = "🔢 STAGE 2/3 · KEYPAD";
      const spacedDigits = m.stage2.stampedDigits.split("").join(" - ");
      headline.textContent = `Apply Sector ${m.stage2.sector} to digits ${spacedDigits}, then punch the 3 transformed digits + # on the glowing keypad.`;
      detail.textContent =
        "Or just read your 3 transformed digits aloud into your mic!";

      heard2.innerHTML = `<span>🎙️ HEARD: <strong>SECTOR ${escapeHtml(m.stage2.sector)} · DIGITS ${escapeHtml(spacedDigits)}</strong></span><span>Transform below → punch CODE + #!</span>`;
      heard2.classList.remove("hidden");

      document.querySelectorAll(".cipher-card").forEach((card) => {
        card.classList.add(
          card.dataset.sector === m.stage2.sector ? "card-match" : "card-dim",
        );
      });

      manualPanel.classList.add("spotlight-amber");
      manualTag.textContent = `👀 USE SECTOR ${m.stage2.sector} RULE`;
      manualTag.classList.remove("hidden");
      keypadCard.classList.add("spotlight-emerald");
      keypadTag.textContent = "🔢 PUNCH 3 DIGITS + # HERE";
      keypadTag.classList.remove("hidden");
      poundBtn.classList.add("pulse-pound");
      return;
    }

    // 2.5 DIRECTOR VANCE HIJACK!
    if (m.stage === "stage2_hijack") {
      objBar.classList.add("mode-hijack");
      modePill.textContent = "⚠️ HIJACK · PRESS *";
      headline.textContent =
        "DIRECTOR VANCE HIJACKED YOUR LINE! Smash the flashing [ * JAM ] button on the keypad RIGHT NOW!";
      detail.textContent =
        "Or yell 'Jam signal / Reroute!' into your mic to break his carrier.";

      keypadCard.classList.add("spotlight-crimson");
      keypadTag.textContent = "⚠ SMASH [ * JAM ] NOW!";
      keypadTag.classList.remove("hidden");
      manualPanel.classList.add("dimmed-panel");
      return;
    }

    // 3. STAGE 3: IRIS SECURITY CORE VOICEPRINT OVERRIDE
    if (m.stage === "stage3_override") {
      objBar.classList.add("mode-iris");
      modePill.textContent = "🎙️ STAGE 3/3 · SPEAK CALLSIGN";
      headline.textContent = `Speak the glowing callsign aloud into your mic: "${m.stage3.callsign}"`;
      detail.textContent = `IRIS Security Core is listening in English (just saying "${m.stage3.keyword}" works too — or dial *9#).`;

      overrideCard.classList.add("spotlight-cyan");
      overrideTag.textContent = `🎙️ SAY "${m.stage3.callsign}" ALOUD`;
      overrideTag.classList.remove("hidden");
      keypadCard.classList.add("dimmed-panel");
      return;
    }

    // ESCAPED / FAILED
    if (m.stage === "escaped") {
      objBar.classList.add("mode-stage2");
      modePill.textContent = `🏆 RANK ${m.rank || "A"} · ESCAPED`;
      headline.textContent = `${scenario.survivorName} made it out alive with ${formatClock(m.remainingSecAtEnd ?? 0)} remaining!`;
      detail.textContent =
        "Pick another sector above or click New Seed for a brand-new procedural escape.";
    } else if (m.stage === "failed") {
      objBar.classList.add("mode-hijack");
      modePill.textContent = "✕ SIGNAL LOST";
      headline.textContent = "Countdown hit 00:00 — click New Seed & Answer Incoming Signal to try again.";
      detail.textContent = "Every call generates fresh procedural codes and override callsigns.";
    }
  }

  function renderMissionSelector() {
    if (!bootstrap) return;
    const container = el("missionSelector");
    container.innerHTML = bootstrap.scenarios
      .map(
        (s) => `
      <button class="mission-pill ${s.id === selectedScenarioId ? "active" : ""}" data-scenario="${escapeHtml(s.id)}" aria-pressed="${s.id === selectedScenarioId ? "true" : "false"}" type="button">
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
        const tag = v.ttsLanguage === "en-GB" ? "UK" : v.speakerId === "iris" ? "AI" : "US";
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
      "state-iris",
      "state-escaped",
    );
    if (m.stage === "stage2_hijack") {
      document.body.classList.add("state-hijacked");
    } else if (m.stage === "stage3_override") {
      document.body.classList.add("state-iris", "state-live");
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
        : m.stage === "stage3_override"
          ? "IRIS CORE · VOICEPRINT AUTHORIZATION"
          : `${scenario.code} · ${scenario.hazard.toUpperCase()}`;

    el("activeSpeakerName").textContent = speaker.name;
    el("activeSpeakerRole").textContent = speaker.role;
    el("activeLangChip").textContent = m.activeLanguage;
    el("activeActorChip").textContent = speaker.actorLabel;

    const carrierPill = el("carrierPill");
    if (m.stage === "stage2_hijack") {
      carrierPill.textContent = "⚠ HIJACKED · DIRECTOR VANCE (en-GB)";
    } else if (m.stage === "stage3_override") {
      carrierPill.textContent = "IRIS CORE · VOICEPRINT ACTIVE";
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
        else if (m.stage === "stage2_hijack" || m.stage === "stage3_override") {
          stepEl.classList.add("active");
        }
      }
    });

    if (m.stage === "stage1_breaker") {
      selectManualTab("stage1");
    } else if (m.stage === "stage2_door") {
      selectManualTab("stage2");
    } else if (m.stage === "stage2_hijack" || m.stage === "stage3_override") {
      selectManualTab("stage3");
    }

    // Dynamic Stage 3 IRIS Override Callsign on the manual
    el("overrideCallsign").textContent = m.stage3.callsign;
    el("overrideClearance").textContent = m.stage3.clearanceCode;
    el("overrideKeyword").textContent = m.stage3.keyword;

    // Keypad contextual hint
    if (m.stage === "stage2_hijack") {
      el("keypadHint").innerHTML =
        `<strong style="color:#fca5a5">SMASH [ * ] RIGHT NOW</strong> to jam Director Vance and connect to IRIS!`;
    } else if (m.stage === "stage3_override") {
      el("keypadHint").innerHTML =
        `Speak <strong>${escapeHtml(m.stage3.callsign)}</strong> aloud — or dial <strong>*9#</strong>!`;
    } else if (m.stage === "stage2_door") {
      el("keypadHint").innerHTML =
        `Punch the <strong>3 transformed cipher digits + #</strong> (or read them aloud)!`;
    } else {
      el("keypadHint").innerHTML =
        `Stage 1 is voice-only! Interrupt &amp; call out the safe wire color (Red, Blue, Yellow, or Green).`;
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
            wire, punch the Sector cipher on your keypad, jam Director Vance, and speak your
            override callsign to IRIS to pop the outer hatch.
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

    updateGuidanceAndSpotlights(state, scenario);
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
      ? `You guided ${scenario.survivorName} out of ${scenario.title} through live barge-in, DTMF override, Director Vance's hijack, and IRIS voiceprint clearance.`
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
    if (isConnectingCall) return;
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

    isConnectingCall = true;
    el("primaryCallBtn").disabled = true;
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
    } finally {
      isConnectingCall = false;
      el("primaryCallBtn").disabled = false;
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
    try {
      const res = await fetch("/api/mission/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callerKey: OPERATOR_KEY, scenarioId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.operatorState) {
        lastDebriefMissionId = null;
        renderOperatorState(data.operatorState);
        showBanner(
          `Loaded fresh procedural mission: ${data.operatorState.activeMission.seedCode}. Click ANSWER INCOMING SIGNAL!`,
          "emerald",
          4000,
        );
      }
    } catch (err) {
      showBanner(
        `Failed to load mission: ${err instanceof Error ? err.message : String(err)}`,
        "crimson",
        5000,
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
      } catch (err) {
        console.error("DEAD SIGNAL SSE operator_state error:", err);
      }
    });
    es.addEventListener("leaderboard", (evt) => {
      try {
        renderLeaderboard(JSON.parse(evt.data));
      } catch (err) {
        console.error("DEAD SIGNAL SSE leaderboard error:", err);
      }
    });
    es.addEventListener("telemetry", (evt) => {
      try {
        prependTelemetry(JSON.parse(evt.data));
      } catch (err) {
        console.error("DEAD SIGNAL SSE telemetry error:", err);
      }
    });
    es.onerror = () => {
      el("sseStatusLabel").textContent = "SSE: Reconnecting...";
    };
  }

  // --- Wire UI Controls ---
  function bindEvents() {
    el("primaryCallBtn").addEventListener("click", () => void togglePrimaryCall());
    el("guideStartBtn").addEventListener("click", () => {
      guideManuallyDismissed = true;
      setGuideVisible(false);
      void togglePrimaryCall();
    });
    el("dismissGuideBtn").addEventListener("click", () => {
      guideManuallyDismissed = true;
      setGuideVisible(false);
    });
    el("toggleGuideBtn").addEventListener("click", () => {
      const currentlyHidden = el("quickGuide").classList.contains("hidden");
      guideManuallyDismissed = !currentlyHidden;
      setGuideVisible(currentlyHidden);
    });
    el("muteMicBtn").addEventListener("click", toggleMute);
    el("newSeedBtn").addEventListener("click", () => void switchScenario(selectedScenarioId));

    document.querySelectorAll(".manual-tab").forEach((btn) => {
      btn.addEventListener("click", () => selectManualTab(btn.dataset.tab));
    });

    el("keypadGrid").querySelectorAll(".dtmf-key").forEach((btn) => {
      btn.addEventListener("click", () => sendKeypadDigit(btn.dataset.digit));
    });

    // Keyboard shortcuts: Escape closes modals/drawers; 0-9*# sends live DTMF
    window.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        if (!el("judgeDrawer").classList.contains("hidden")) {
          el("judgeDrawer").classList.add("hidden");
        }
        if (!el("debriefModal").classList.contains("hidden")) {
          el("debriefModal").classList.add("hidden");
        }
        return;
      }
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
      try {
        const res = await fetch("/api/mission/wipe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ callerKey: OPERATOR_KEY }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.operatorState) {
          lastDebriefMissionId = null;
          renderOperatorState(data.operatorState);
          showBanner("Operator stats reset cleanly.", "amber", 3000);
        }
      } catch (err) {
        showBanner(
          `Reset failed: ${err instanceof Error ? err.message : String(err)}`,
          "crimson",
          5000,
        );
      }
    });
  }

  async function init() {
    initWaveformBars();
    bindEvents();

    const res = await fetch(`/api/bootstrap?callerKey=${encodeURIComponent(OPERATOR_KEY)}`);
    if (!res.ok) throw new Error(`Bootstrap failed (HTTP ${res.status})`);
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
      `STT: Deepgram nova-3-general (en-US)`,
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
