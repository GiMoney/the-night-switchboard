import crypto from "node:crypto";
import type {
  LeaderboardEntry,
  LiveTelemetryEvent,
  OperatorState,
} from "../types/game.js";

export type TerminalBroadcast =
  | { type: "telemetry"; event: LiveTelemetryEvent }
  | { type: "operator_state"; state: OperatorState }
  | { type: "leaderboard"; entries: LeaderboardEntry[] };

type Listener = (payload: TerminalBroadcast) => void;

export class DeadSignalEventBus {
  private readonly listeners = new Set<Listener>();
  private readonly recentEvents: LiveTelemetryEvent[] = [];
  private readonly maxRecent = 120;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emitTelemetry(
    input: Omit<LiveTelemetryEvent, "id" | "timestamp">,
  ): LiveTelemetryEvent {
    const event: LiveTelemetryEvent = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...input,
    };
    this.recentEvents.push(event);
    if (this.recentEvents.length > this.maxRecent) {
      this.recentEvents.shift();
    }
    this.broadcast({ type: "telemetry", event });
    return event;
  }

  emitOperatorState(state: OperatorState): void {
    this.broadcast({ type: "operator_state", state });
  }

  emitLeaderboard(entries: LeaderboardEntry[]): void {
    this.broadcast({ type: "leaderboard", entries });
  }

  getRecentEvents(callerKey?: string): LiveTelemetryEvent[] {
    if (!callerKey) return [...this.recentEvents];
    return this.recentEvents.filter((e) => e.callerKey === callerKey);
  }

  private broadcast(payload: TerminalBroadcast): void {
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // Isolate dropped SSE client errors from live phone sessions.
      }
    }
  }
}
