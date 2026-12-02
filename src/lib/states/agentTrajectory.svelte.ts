/**
 * Session-log state for the Trajectory view - Svelte 5 runes.
 *
 * Keyed by sessionId, like the run store, so a log loaded for one session
 * survives switching away and back.
 *
 * The log is read from disk rather than reduced from the run stream: the agent
 * appends an entry when a message commits, so the view refetches on commit
 * boundaries (a few reads per turn) instead of maintaining a second reducer
 * that could drift from the file. In-flight streaming is therefore not in the
 * ledger — a partial assistant message is not yet a log entry.
 */

import type { SessionLog, UUID } from "$lib/types";
import { getAgentSessionLog } from "$lib/api/agentSession";

export interface TrajectoryLoadState {
  log: SessionLog | null;
  loading: boolean;
  error: string | null;
  /** Whether a log was loaded at least once (tells "empty" from "not yet"). */
  hydrated: boolean;
}

function createEmptyState(): TrajectoryLoadState {
  return { log: null, loading: false, error: null, hydrated: false };
}

// Reference-stable placeholder so template reads never write `$state`.
const EMPTY_STATE: TrajectoryLoadState = Object.freeze(createEmptyState());

class AgentTrajectoryStore {
  private states = $state<Record<string, TrajectoryLoadState>>({});

  // Sessions with a fetch in flight; a second request for the same session
  // joins the first instead of racing it. Non-reactive bookkeeping.
  private inFlight = new Set<string>();

  /** Reactive read; the frozen placeholder stands in before a first load. */
  stateFor(sessionId: UUID): TrajectoryLoadState {
    return this.states[sessionId] ?? EMPTY_STATE;
  }

  private ensureState(sessionId: UUID): TrajectoryLoadState {
    if (!this.states[sessionId]) {
      this.states[sessionId] = createEmptyState();
    }
    return this.states[sessionId];
  }

  /** Load once; a session that already has a log is left alone. */
  async load(sessionId: UUID): Promise<void> {
    if (this.states[sessionId]?.hydrated) {
      return;
    }
    await this.refresh(sessionId);
  }

  /**
   * Refetch the log. The previous log stays visible while the request is in
   * flight, so a refetch after a committed turn never blanks the ledger.
   */
  async refresh(sessionId: UUID): Promise<void> {
    if (!sessionId || this.inFlight.has(sessionId)) {
      return;
    }
    this.inFlight.add(sessionId);
    const state = this.ensureState(sessionId);
    state.loading = true;
    try {
      const log = await getAgentSessionLog(sessionId);
      const target = this.ensureState(sessionId);
      target.log = log;
      target.error = null;
      target.hydrated = true;
    } catch (error) {
      const target = this.ensureState(sessionId);
      target.error = error instanceof Error ? error.message : String(error);
      // A failed refresh keeps whatever was already loaded; only a first load
      // with nothing to show surfaces as an error state.
      target.hydrated = target.log !== null;
    } finally {
      this.ensureState(sessionId).loading = false;
      this.inFlight.delete(sessionId);
    }
  }

  /** Drop a session's cached log (session deleted, or its transcript reset). */
  forget(sessionId: UUID): void {
    delete this.states[sessionId];
  }
}

export const agentTrajectoryStore = new AgentTrajectoryStore();
