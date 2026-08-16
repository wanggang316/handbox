/**
 * Projects ledger records onto the Trajectory overview's three lanes.
 *
 * Two domains, chosen by the toolbar's Duration control:
 *  - `sequence` gives every record an equal-width block, so structure is
 *    readable regardless of how long anything took;
 *  - `duration` uses recorded time, with the idle gaps *between* operations
 *    removed. Without that compression a session where the user thought for
 *    two minutes renders every actual operation as a hairline. The tooltip
 *    still reports real wall-clock start and end, so nothing is lost — only
 *    the axis is compressed.
 *
 * Records with no recorded start never enter the timed domain: an unknown time
 * is left out rather than placed somewhere plausible.
 */

import type { TrajectoryRecord, TrajectoryRecordKind } from "./model";

export type TrajectoryTimelineMode = "sequence" | "duration";

/** The three semantic lanes, top to bottom. */
export type TrajectoryLane = 0 | 1 | 2;

export interface TrajectoryTimeRange {
  start: number;
  end: number;
}

export interface TrajectoryTimelineSpan extends TrajectoryTimeRange {
  /** Ledger index of the record this span projects. */
  index: number;
  recordId: string;
  kind: TrajectoryRecordKind;
  lane: TrajectoryLane;
  isError: boolean;
  /** Real wall-clock start, independent of the projected domain. */
  startedAt: number | null;
  durationMs: number | null;
}

export interface TrajectoryTimelineTurn {
  turn: number;
  /** Position in the projected domain where the turn opens. */
  time: number;
}

export interface TrajectoryTimelineModel extends TrajectoryTimeRange {
  spans: TrajectoryTimelineSpan[];
  turns: TrajectoryTimelineTurn[];
}

/** Which lane a record's kind belongs to. */
export function laneOf(kind: TrajectoryRecordKind): TrajectoryLane {
  if (kind === "tool") {
    return 2;
  }
  if (kind === "assistant") {
    return 1;
  }
  return 0;
}

function spanOf(
  record: TrajectoryRecord,
  start: number,
  end: number,
  lane: TrajectoryLane,
): TrajectoryTimelineSpan {
  return {
    index: record.index,
    recordId: record.id,
    kind: record.kind,
    lane,
    isError: record.isError,
    startedAt: record.startedAt,
    durationMs: record.durationMs,
    start,
    end,
  };
}

/**
 * Build the overview model for `records` in the requested domain, or null when
 * nothing is projectable.
 */
export function deriveTimeline(
  records: readonly TrajectoryRecord[],
  mode: TrajectoryTimelineMode,
): TrajectoryTimelineModel | null {
  return mode === "duration" ? timedModel(records) : sequenceModel(records);
}

function sequenceModel(
  records: readonly TrajectoryRecord[],
): TrajectoryTimelineModel | null {
  if (records.length === 0) {
    return null;
  }
  const spans = records.map((record, offset) =>
    spanOf(record, offset, offset + 1, laneOf(record.kind)),
  );
  return {
    start: 0,
    end: records.length,
    spans,
    turns: turnStarts(records, spans),
  };
}

function timedModel(
  records: readonly TrajectoryRecord[],
): TrajectoryTimelineModel | null {
  const timed = records.filter(
    (record): record is TrajectoryRecord & { startedAt: number } =>
      record.startedAt !== null && Number.isFinite(record.startedAt),
  );
  if (timed.length === 0) {
    return null;
  }

  // Walking in start order, accumulate how much dead time precedes each record
  // so the projection can subtract it. `coveredUntil` tracks the furthest end
  // seen, so a gap inside an overlapping cluster is not counted as idle.
  const idleBefore = new Map<string, number>();
  let removedIdle = 0;
  let coveredUntil: number | null = null;
  const ordered = [...timed].sort(
    (left, right) =>
      left.startedAt - right.startedAt || left.index - right.index,
  );
  for (const record of ordered) {
    if (coveredUntil !== null && record.startedAt > coveredUntil) {
      removedIdle += record.startedAt - coveredUntil;
    }
    idleBefore.set(record.id, removedIdle);
    const end = record.startedAt + (record.durationMs ?? 0);
    coveredUntil = coveredUntil === null ? end : Math.max(coveredUntil, end);
  }

  const spans = timed.map((record) => {
    const offset = idleBefore.get(record.id) ?? 0;
    const start = record.startedAt - offset;
    return spanOf(
      record,
      start,
      start + (record.durationMs ?? 0),
      laneOf(record.kind),
    );
  });

  return {
    start: Math.min(...spans.map((span) => span.start)),
    end: Math.max(...spans.map((span) => span.end)),
    spans,
    turns: turnStarts(timed, spans),
  };
}

/** Where each turn opens in the projected domain. */
function turnStarts(
  records: readonly TrajectoryRecord[],
  spans: readonly TrajectoryTimelineSpan[],
): TrajectoryTimelineTurn[] {
  const byIndex = new Map(spans.map((span) => [span.index, span]));
  const opened = new Map<number, number>();
  for (const record of records) {
    if (record.turn < 1 || opened.has(record.turn)) {
      continue;
    }
    const span = byIndex.get(record.index);
    if (span) {
      opened.set(record.turn, span.start);
    }
  }
  return [...opened.entries()]
    .map(([turn, time]) => ({ turn, time }))
    .sort((left, right) => left.time - right.time);
}

/**
 * Ledger indexes whose span overlaps `range`, inclusive on both edges — the
 * selection behaviour of a network waterfall: a record that was running at any
 * point inside the interval stays visible.
 */
export function focusedIndexes(
  model: TrajectoryTimelineModel,
  range: TrajectoryTimeRange,
): ReadonlySet<number> {
  const low = Math.min(range.start, range.end);
  const high = Math.max(range.start, range.end);
  return new Set(
    model.spans
      .filter((span) => span.start <= high && span.end >= low)
      .map((span) => span.index),
  );
}
