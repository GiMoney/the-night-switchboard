import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generateMission } from "../game/missionEngine.js";
import { SCENARIOS } from "../game/scenarios.js";
import type {
  ActiveMission,
  CompletedMissionRecord,
  ConversationTurn,
  LeaderboardEntry,
  OperatorState,
  ScenarioId,
  SpeakerId,
  SupportedLanguageCode,
} from "../types/game.js";

export interface ReconnectSessionSnapshot {
  sessionId: string;
  callSid: string;
  callerKey: string;
  activeSpeaker: SpeakerId;
  activeLanguage: SupportedLanguageCode;
  scenarioId: ScenarioId;
  updatedAt: string;
}

function maskCallerLabel(callerKey: string): string {
  if (/^\+?\d{7,15}$/.test(callerKey)) {
    return `Operator ••••${callerKey.slice(-4)}`;
  }
  return callerKey;
}

export class DeadSignalStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseSync(databasePath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS operators (
        caller_key TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS active_sessions (
        session_id TEXT PRIMARY KEY,
        call_sid TEXT NOT NULL,
        caller_key TEXT NOT NULL,
        active_speaker TEXT NOT NULL,
        active_language TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS leaderboard (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        caller_key TEXT NOT NULL,
        display_label TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        scenario_title TEXT NOT NULL,
        survivor_name TEXT NOT NULL,
        rank TEXT NOT NULL,
        remaining_sec INTEGER NOT NULL,
        barge_in_saves INTEGER NOT NULL,
        completed_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_leaderboard_rank_time
        ON leaderboard (remaining_sec DESC, completed_at DESC);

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

  getOperator(callerKey: string): OperatorState | null {
    const row = this.db
      .prepare("SELECT state_json FROM operators WHERE caller_key = ?")
      .get(callerKey) as { state_json: string } | undefined;
    if (!row) return null;
    return JSON.parse(row.state_json) as OperatorState;
  }

  getOrCreateOperator(
    callerKey: string,
    options: { scenarioId?: ScenarioId; incrementCallCount?: boolean; seed?: string } = {},
  ): OperatorState {
    const existing = this.getOperator(callerKey);
    const now = new Date().toISOString();
    if (existing) {
      if (options.incrementCallCount) {
        existing.callCount += 1;
        existing.updatedAt = now;
        this.saveOperator(existing);
      }
      return existing;
    }

    const scenarioId: ScenarioId = options.scenarioId ?? "meridian";
    const fresh: OperatorState = {
      callerKey,
      displayLabel: maskCallerLabel(callerKey),
      callCount: options.incrementCallCount ? 1 : 0,
      rescuesCompleted: 0,
      currentStreak: 0,
      bestRemainingSec: 0,
      activeMission: generateMission(scenarioId, { seed: options.seed }),
      transcript: [],
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    this.saveOperator(fresh);
    return fresh;
  }

  startFreshMission(
    callerKey: string,
    scenarioId: ScenarioId,
    options: { seed?: string; incrementCallCount?: boolean } = {},
  ): OperatorState {
    const operator = this.getOrCreateOperator(callerKey, { scenarioId });
    if (options.incrementCallCount) {
      operator.callCount += 1;
    }
    operator.activeMission = generateMission(scenarioId, { seed: options.seed });
    operator.transcript = [];
    this.saveOperator(operator);
    return operator;
  }

  resetOperator(callerKey: string, scenarioId: ScenarioId = "meridian"): OperatorState {
    const existing = this.getOperator(callerKey);
    const now = new Date().toISOString();
    const fresh: OperatorState = {
      callerKey,
      displayLabel: maskCallerLabel(callerKey),
      callCount: existing?.callCount ?? 0,
      rescuesCompleted: existing?.rescuesCompleted ?? 0,
      currentStreak: existing?.currentStreak ?? 0,
      bestRemainingSec: existing?.bestRemainingSec ?? 0,
      activeMission: generateMission(scenarioId),
      transcript: [],
      history: existing?.history ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.saveOperator(fresh);
    return fresh;
  }

  wipeOperator(callerKey: string): OperatorState {
    this.db.prepare("DELETE FROM operators WHERE caller_key = ?").run(callerKey);
    this.db.prepare("DELETE FROM leaderboard WHERE caller_key = ?").run(callerKey);
    return this.getOrCreateOperator(callerKey);
  }

  saveOperator(state: OperatorState): void {
    state.updatedAt = new Date().toISOString();
    if (state.transcript.length > 60) {
      state.transcript = state.transcript.slice(-60);
    }
    if (state.history.length > 25) {
      state.history = state.history.slice(-25);
    }
    this.db
      .prepare(
        `INSERT INTO operators (caller_key, state_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(caller_key) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
      )
      .run(state.callerKey, JSON.stringify(state), state.updatedAt);
  }

  appendTurn(callerKey: string, turn: ConversationTurn): OperatorState {
    const state = this.getOrCreateOperator(callerKey);
    state.transcript.push(turn);
    this.saveOperator(state);
    return state;
  }

  replaceLastAssistantTurnOnInterrupt(
    callerKey: string,
    speakerId: SpeakerId,
    utteranceUntilInterrupt: string,
  ): OperatorState {
    const state = this.getOrCreateOperator(callerKey);
    const trimmed = utteranceUntilInterrupt.trim();
    for (let i = state.transcript.length - 1; i >= 0; i -= 1) {
      const turn = state.transcript[i];
      if (turn.role === "assistant" && turn.speakerId === speakerId) {
        if (trimmed) {
          turn.content = `${trimmed} — [interrupted]`;
        }
        turn.interrupted = true;
        break;
      }
    }
    this.saveOperator(state);
    return state;
  }

  recordCompletedMission(
    callerKey: string,
    mission: ActiveMission,
    escaped: boolean,
    rank: "S" | "A" | "B" | "F",
    remainingSec: number,
  ): OperatorState {
    const state = this.getOrCreateOperator(callerKey);
    const scenario = SCENARIOS[mission.scenarioId];
    const completedAt = new Date().toISOString();

    const record: CompletedMissionRecord = {
      missionId: mission.missionId,
      seedCode: mission.seedCode,
      scenarioId: mission.scenarioId,
      scenarioTitle: scenario.title,
      survivorName: scenario.survivorName,
      escaped,
      rank,
      remainingSec,
      bargeInSaves: mission.bargeInSaves,
      mistakes: mission.mistakes,
      completedAt,
    };

    state.history.unshift(record);
    if (escaped) {
      state.rescuesCompleted += 1;
      state.currentStreak += 1;
      state.bestRemainingSec = Math.max(state.bestRemainingSec, remainingSec);

      if (rank !== "F") {
        this.db
          .prepare(
            `INSERT INTO leaderboard (
               caller_key, display_label, scenario_id, scenario_title,
               survivor_name, rank, remaining_sec, barge_in_saves, completed_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            callerKey,
            state.displayLabel,
            mission.scenarioId,
            scenario.title,
            scenario.survivorName,
            rank,
            remainingSec,
            mission.bargeInSaves,
            completedAt,
          );
      }
    } else {
      state.currentStreak = 0;
    }

    this.saveOperator(state);
    return state;
  }

  getLeaderboard(limit = 8): LeaderboardEntry[] {
    const rows = this.db
      .prepare(
        `SELECT display_label, scenario_id, scenario_title, survivor_name,
                rank, remaining_sec, barge_in_saves, completed_at
         FROM leaderboard
         ORDER BY remaining_sec DESC, barge_in_saves DESC, completed_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<{
      display_label: string;
      scenario_id: ScenarioId;
      scenario_title: string;
      survivor_name: string;
      rank: "S" | "A" | "B";
      remaining_sec: number;
      barge_in_saves: number;
      completed_at: string;
    }>;

    return rows.map((r) => ({
      displayLabel: r.display_label,
      scenarioId: r.scenario_id,
      scenarioTitle: r.scenario_title,
      survivorName: r.survivor_name,
      rank: r.rank,
      remainingSec: Number(r.remaining_sec),
      bargeInSaves: Number(r.barge_in_saves),
      completedAt: r.completed_at,
    }));
  }

  listRecentOperators(limit = 12): OperatorState[] {
    const rows = this.db
      .prepare("SELECT state_json FROM operators ORDER BY updated_at DESC LIMIT ?")
      .all(limit) as Array<{ state_json: string }>;
    return rows.map((r) => JSON.parse(r.state_json) as OperatorState);
  }

  saveSessionSnapshot(snapshot: ReconnectSessionSnapshot): void {
    this.pruneStaleSessionSnapshots();
    this.db
      .prepare(
        `INSERT INTO active_sessions (
           session_id, call_sid, caller_key, active_speaker,
           active_language, scenario_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           call_sid = excluded.call_sid,
           caller_key = excluded.caller_key,
           active_speaker = excluded.active_speaker,
           active_language = excluded.active_language,
           scenario_id = excluded.scenario_id,
           updated_at = excluded.updated_at`,
      )
      .run(
        snapshot.sessionId,
        snapshot.callSid,
        snapshot.callerKey,
        snapshot.activeSpeaker,
        snapshot.activeLanguage,
        snapshot.scenarioId,
        snapshot.updatedAt,
      );
  }

  pruneStaleSessionSnapshots(maxAgeMs = 60 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
    const res = this.db
      .prepare("DELETE FROM active_sessions WHERE updated_at < ?")
      .run(cutoff);
    return Number(res.changes ?? 0);
  }

  getSessionSnapshot(sessionId: string): ReconnectSessionSnapshot | null {
    const row = this.db
      .prepare(
        `SELECT session_id, call_sid, caller_key, active_speaker,
                active_language, scenario_id, updated_at
         FROM active_sessions WHERE session_id = ?`,
      )
      .get(sessionId) as
      | {
          session_id: string;
          call_sid: string;
          caller_key: string;
          active_speaker: SpeakerId;
          active_language: SupportedLanguageCode;
          scenario_id: ScenarioId;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      sessionId: row.session_id,
      callSid: row.call_sid,
      callerKey: row.caller_key,
      activeSpeaker: row.active_speaker,
      activeLanguage: row.active_language,
      scenarioId: row.scenario_id,
      updatedAt: row.updated_at,
    };
  }

  deleteSessionSnapshot(sessionId: string): void {
    this.db.prepare("DELETE FROM active_sessions WHERE session_id = ?").run(sessionId);
  }

  checkAndRecordOutboundRateLimit(
    destinationE164: string,
    maxPerNumberPerDay: number,
    maxGlobalPerDay = 15,
  ): {
    allowed: boolean;
    usedInLast24h: number;
    globalUsedInLast24h: number;
    reason?: "per_number" | "global";
  } {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const perNumRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM outbound_rate_limits
         WHERE destination_e164 = ? AND created_at >= ?`,
      )
      .get(destinationE164, cutoff) as { cnt: number };
    const globalRow = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM outbound_rate_limits
         WHERE created_at >= ?`,
      )
      .get(cutoff) as { cnt: number };

    const used = Number(perNumRow?.cnt ?? 0);
    const globalUsed = Number(globalRow?.cnt ?? 0);
    if (used >= maxPerNumberPerDay) {
      return {
        allowed: false,
        usedInLast24h: used,
        globalUsedInLast24h: globalUsed,
        reason: "per_number",
      };
    }
    if (globalUsed >= maxGlobalPerDay) {
      return {
        allowed: false,
        usedInLast24h: used,
        globalUsedInLast24h: globalUsed,
        reason: "global",
      };
    }
    this.db
      .prepare(
        "INSERT INTO outbound_rate_limits (destination_e164, created_at) VALUES (?, ?)",
      )
      .run(destinationE164, new Date().toISOString());
    return {
      allowed: true,
      usedInLast24h: used + 1,
      globalUsedInLast24h: globalUsed + 1,
    };
  }
}
