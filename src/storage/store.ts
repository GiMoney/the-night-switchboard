import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { CHARACTERS, CLUES, VALID_EXTENSIONS } from "../story/caseData.js";
import type {
  AccusationResult,
  CallerCaseState,
  CharacterMemory,
  ConversationTurn,
  DiscoveredClue,
  ExposedContradiction,
  ExtensionId,
  SupportedLanguageCode,
} from "../types/game.js";

export interface ReconnectSessionSnapshot {
  sessionId: string;
  callSid: string;
  callerKey: string;
  activeExtension: ExtensionId;
  activeLanguage: SupportedLanguageCode;
  updatedAt: string;
}

function createInitialCharacterMemory(): Record<ExtensionId, CharacterMemory> {
  const result = {} as Record<ExtensionId, CharacterMemory>;
  for (const ext of VALID_EXTENSIONS) {
    result[ext] = {
      extension: ext,
      callsCount: ext === "0" ? 1 : 0,
      nervousness: ext === "204" ? 45 : ext === "409" ? 15 : 10,
      trust: ext === "0" || ext === "501" ? 75 : 40,
      interruptedCount: 0,
      lastSpokenAt: null,
    };
  }
  return result;
}

function maskPhoneLabel(callerKey: string): string {
  if (/^\+?\d{7,15}$/.test(callerKey)) {
    return `Caller ••••${callerKey.slice(-4)}`;
  }
  return callerKey;
}

export class SwitchboardStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS caller_cases (
        caller_key TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_sessions (
        session_id TEXT PRIMARY KEY,
        call_sid TEXT NOT NULL,
        caller_key TEXT NOT NULL,
        active_extension TEXT NOT NULL,
        active_language TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outbound_rate_limits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        destination_e164 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_outbound_dest_time
        ON outbound_rate_limits (destination_e164, created_at);
    `);
  }

  close(): void {
    this.db.close();
  }

  getCase(callerKey: string): CallerCaseState | null {
    const row = this.db
      .prepare("SELECT state_json FROM caller_cases WHERE caller_key = ?")
      .get(callerKey) as { state_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.state_json) as CallerCaseState;
  }

  getOrCreateCase(callerKey: string, incrementCallCount = false): CallerCaseState {
    const existing = this.getCase(callerKey);
    const now = new Date().toISOString();
    if (existing) {
      if (incrementCallCount) {
        existing.callCount += 1;
        existing.updatedAt = now;
        this.saveCase(existing);
      }
      return existing;
    }

    const fresh: CallerCaseState = {
      callerKey,
      displayLabel: maskPhoneLabel(callerKey),
      callCount: incrementCallCount ? 1 : 0,
      activeExtension: "0",
      activeLanguage: "en-US",
      clues: [],
      contradictions: [],
      characterMemory: createInitialCharacterMemory(),
      transcript: [],
      accusation: null,
      outboundCallbackScheduled: false,
      createdAt: now,
      updatedAt: now,
    };
    this.saveCase(fresh);
    return fresh;
  }

  saveCase(state: CallerCaseState): void {
    state.updatedAt = new Date().toISOString();
    // Bound stored transcript so long play sessions remain snappy for LLM context & SSE payloads.
    if (state.transcript.length > 80) {
      state.transcript = state.transcript.slice(-80);
    }
    this.db
      .prepare(
        `INSERT INTO caller_cases (caller_key, state_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(caller_key) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
      .run(state.callerKey, JSON.stringify(state), state.updatedAt);
  }

  resetCase(callerKey: string): CallerCaseState {
    this.db.prepare("DELETE FROM caller_cases WHERE caller_key = ?").run(callerKey);
    return this.getOrCreateCase(callerKey, false);
  }

  listRecentCases(limit = 15): CallerCaseState[] {
    const rows = this.db
      .prepare("SELECT state_json FROM caller_cases ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Array<{ state_json: string }>;
    return rows.map((r) => JSON.parse(r.state_json) as CallerCaseState);
  }

  unlockClue(
    callerKey: string,
    clueId: string,
    viaExtension: ExtensionId,
    customNote?: string,
  ): { state: CallerCaseState; newlyUnlocked: boolean; clue: DiscoveredClue | null } {
    const state = this.getOrCreateCase(callerKey);
    const def = CLUES[clueId];
    if (!def) {
      return { state, newlyUnlocked: false, clue: null };
    }
    const existing = state.clues.find((c) => c.clueId === clueId);
    if (existing) {
      return { state, newlyUnlocked: false, clue: existing };
    }
    const clue: DiscoveredClue = {
      clueId,
      discoveredAt: new Date().toISOString(),
      discoveredVia: viaExtension,
      note: customNote?.trim() || def.shortDetail,
    };
    state.clues.push(clue);
    this.saveCase(state);
    return { state, newlyUnlocked: true, clue };
  }

  recordContradiction(
    callerKey: string,
    suspectExtension: ExtensionId,
    claim: string,
    contradictingClueId: string,
  ): {
    state: CallerCaseState;
    newlyExposed: boolean;
    contradiction: ExposedContradiction;
  } {
    const state = this.getOrCreateCase(callerKey);
    const existing = state.contradictions.find(
      (c) =>
        c.suspectExtension === suspectExtension &&
        c.contradictingClueId === contradictingClueId,
    );
    if (existing) {
      return { state, newlyExposed: false, contradiction: existing };
    }
    const contradiction: ExposedContradiction = {
      id: `${suspectExtension}:${contradictingClueId}`,
      suspectExtension,
      claim,
      contradictingClueId,
      exposedAt: new Date().toISOString(),
    };
    state.contradictions.push(contradiction);
    const mem = state.characterMemory[suspectExtension];
    if (mem) {
      mem.nervousness = Math.min(100, mem.nervousness + 35);
      mem.trust = Math.max(0, mem.trust - 15);
    }
    this.saveCase(state);
    return { state, newlyExposed: true, contradiction };
  }

  recordInterruption(callerKey: string, extension: ExtensionId): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    const mem = state.characterMemory[extension];
    if (mem) {
      mem.interruptedCount += 1;
      mem.nervousness = Math.min(100, mem.nervousness + 12);
    }
    this.saveCase(state);
    return state;
  }

  setExtensionAndLanguage(
    callerKey: string,
    extension: ExtensionId,
    language?: SupportedLanguageCode,
  ): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    const changedExt = state.activeExtension !== extension;
    state.activeExtension = extension;
    state.activeLanguage = language ?? CHARACTERS[extension].ttsLanguage;
    const mem = state.characterMemory[extension];
    if (mem) {
      if (changedExt) mem.callsCount += 1;
      mem.lastSpokenAt = new Date().toISOString();
    }
    this.saveCase(state);
    return state;
  }

  appendTurn(callerKey: string, turn: ConversationTurn): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    state.transcript.push(turn);
    const mem = state.characterMemory[turn.extension];
    if (mem) {
      mem.lastSpokenAt = turn.timestamp;
    }
    this.saveCase(state);
    return state;
  }

  replaceLastAssistantTurnOnInterrupt(
    callerKey: string,
    extension: ExtensionId,
    utteranceUntilInterrupt: string,
  ): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    const trimmed = utteranceUntilInterrupt.trim();
    for (let i = state.transcript.length - 1; i >= 0; i -= 1) {
      const turn = state.transcript[i];
      if (turn.role === "assistant" && turn.extension === extension) {
        turn.content = trimmed
          ? `${trimmed} [interrupted by caller]`
          : "[interrupted by caller before finishing]";
        turn.interrupted = true;
        break;
      }
    }
    this.saveCase(state);
    return state;
  }

  saveAccusation(callerKey: string, result: AccusationResult): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    state.accusation = result;
    this.saveCase(state);
    return state;
  }

  markOutboundScheduled(callerKey: string): CallerCaseState {
    const state = this.getOrCreateCase(callerKey);
    state.outboundCallbackScheduled = true;
    this.saveCase(state);
    return state;
  }

  saveSessionSnapshot(snapshot: ReconnectSessionSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO active_sessions (session_id, call_sid, caller_key, active_extension, active_language, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           call_sid = excluded.call_sid,
           caller_key = excluded.caller_key,
           active_extension = excluded.active_extension,
           active_language = excluded.active_language,
           updated_at = excluded.updated_at`,
      )
      .run(
        snapshot.sessionId,
        snapshot.callSid,
        snapshot.callerKey,
        snapshot.activeExtension,
        snapshot.activeLanguage,
        snapshot.updatedAt,
      );
  }

  getSessionSnapshot(sessionId: string): ReconnectSessionSnapshot | null {
    const row = this.db
      .prepare(
        `SELECT session_id, call_sid, caller_key, active_extension, active_language, updated_at
         FROM active_sessions WHERE session_id = ?`,
      )
      .get(sessionId) as
      | {
          session_id: string;
          call_sid: string;
          caller_key: string;
          active_extension: ExtensionId;
          active_language: SupportedLanguageCode;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      sessionId: row.session_id,
      callSid: row.call_sid,
      callerKey: row.caller_key,
      activeExtension: row.active_extension,
      activeLanguage: row.active_language,
      updatedAt: row.updated_at,
    };
  }

  deleteSessionSnapshot(sessionId: string): void {
    this.db.prepare("DELETE FROM active_sessions WHERE session_id = ?").run(sessionId);
  }

  /**
   * Anti-fraud guard: caps outbound calls per destination E.164 phone number over a rolling 24h window.
   */
  checkAndRecordOutboundRateLimit(
    destinationE164: string,
    maxPerDay: number,
  ): { allowed: boolean; usedInLast24h: number } {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM outbound_rate_limits
         WHERE destination_e164 = ? AND created_at >= ?`,
      )
      .get(destinationE164, cutoff) as { cnt: number };

    const used = Number(row?.cnt ?? 0);
    if (used >= maxPerDay) {
      return { allowed: false, usedInLast24h: used };
    }
    this.db
      .prepare(
        "INSERT INTO outbound_rate_limits (destination_e164, created_at) VALUES (?, ?)",
      )
      .run(destinationE164, new Date().toISOString());
    return { allowed: true, usedInLast24h: used + 1 };
  }
}
