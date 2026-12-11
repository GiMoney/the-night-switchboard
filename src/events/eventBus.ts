import crypto from "node:crypto";
import type { CallerCaseState, LiveTelemetryEvent } from "../types/game.js";

export type CaseBoardBroadcast =
  | { type: "telemetry"; event: LiveTelemetryEvent }
  | { type: "case_state"; state: CallerCaseState };

type Listener = (payload: CaseBoardBroadcast) => void;

export class SwitchboardEventBus {
  private readonly listeners = new Set<Listener>();
  private readonly recentEvents: LiveTelemetryEvent[] = [];
  private readonly maxRecent = 100;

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

  emitCaseState(state: CallerCaseState): void {
    this.broadcast({ type: "case_state", state });
  }

  getRecentEvents(callerKey?: string): LiveTelemetryEvent[] {
    if (!callerKey) return [...this.recentEvents];
    return this.recentEvents.filter((e) => e.callerKey === callerKey);
  }

  private broadcast(payload: CaseBoardBroadcast): void {
    for (const listener of this.listeners) {
      try {
        listener(payload);
      } catch {
        // Isolate subscriber errors so a dropped SSE client never disrupts a live phone call.
      }
    }
  }
}
