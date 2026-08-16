import { describe, expect, it } from "vitest";
import { deriveTimeline, focusedIndexes, laneOf } from "./timeline";
import type { TrajectoryRecord, TrajectoryRecordKind } from "./model";

function record(
  index: number,
  kind: TrajectoryRecordKind,
  startedAt: number | null,
  durationMs: number | null,
  turn = 1,
): TrajectoryRecord {
  return {
    id: `r-${index}`,
    index,
    kind,
    turn,
    step: null,
    request: null,
    parentId: null,
    preview: "",
    resultPreview: "",
    startedAt,
    durationMs,
    isError: false,
    inContext: true,
    searchText: "",
    raw: null,
    detail: { kind: "user", text: "", images: [] },
  };
}

describe("laneOf", () => {
  it("keeps input, model and tool activity on separate lanes", () => {
    expect(laneOf("user")).toBe(0);
    expect(laneOf("system")).toBe(0);
    expect(laneOf("compaction")).toBe(0);
    expect(laneOf("assistant")).toBe(1);
    expect(laneOf("tool")).toBe(2);
  });
});

describe("deriveTimeline", () => {
  it("gives every record an equal block in sequence mode", () => {
    const records = [
      record(1, "user", 1_000, 0),
      record(2, "assistant", 1_000, 5_000),
      record(3, "tool", null, null),
    ];

    const model = deriveTimeline(records, "sequence");

    expect(model?.end).toBe(3);
    expect(model?.spans.map((span) => [span.start, span.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it("removes idle gaps but keeps recorded durations in duration mode", () => {
    const records = [
      record(1, "assistant", 0, 1_000),
      // 60s of user think time between the two operations.
      record(2, "assistant", 61_000, 2_000),
    ];

    const model = deriveTimeline(records, "duration");

    expect(model?.spans.map((span) => [span.start, span.end])).toEqual([
      [0, 1_000],
      [1_000, 3_000],
    ]);
    expect(model?.end).toBe(3_000);
  });

  it("keeps overlapping parallel calls overlapping", () => {
    const records = [record(1, "tool", 100, 500), record(2, "tool", 100, 300)];

    const model = deriveTimeline(records, "duration");

    // The domain keeps absolute offsets; only the gaps between operations are
    // removed, so two calls issued together still start together.
    expect(model?.spans.map((span) => [span.start, span.end])).toEqual([
      [100, 600],
      [100, 400],
    ]);
    expect(model?.start).toBe(100);
  });

  it("leaves records with no recorded start out of the timed domain", () => {
    const records = [
      record(1, "assistant", null, null),
      record(2, "assistant", 500, 100),
    ];

    const model = deriveTimeline(records, "duration");

    expect(model?.spans.map((span) => span.index)).toEqual([2]);
  });

  it("reports nothing to draw when no record carries a start", () => {
    expect(
      deriveTimeline([record(1, "assistant", null, null)], "duration"),
    ).toBeNull();
    expect(deriveTimeline([], "sequence")).toBeNull();
  });

  it("marks where each turn opens in the projected domain", () => {
    const records = [
      record(1, "user", 0, 0, 1),
      record(2, "assistant", 0, 1_000, 1),
      record(3, "user", 61_000, 0, 2),
      record(4, "assistant", 61_000, 500, 2),
    ];

    const model = deriveTimeline(records, "duration");

    expect(model?.turns).toEqual([
      { turn: 1, time: 0 },
      { turn: 2, time: 1_000 },
    ]);
  });
});

describe("focusedIndexes", () => {
  it("includes any record running at some point inside the interval", () => {
    const records = [
      record(1, "assistant", 0, 1_000),
      record(2, "assistant", 1_000, 1_000),
      record(3, "assistant", 2_000, 1_000),
    ];
    const model = deriveTimeline(records, "duration");

    const focused = focusedIndexes(model!, { start: 1_500, end: 2_200 });

    expect([...focused].sort()).toEqual([2, 3]);
  });

  it("accepts a range dragged right to left", () => {
    const model = deriveTimeline([record(1, "assistant", 0, 100)], "duration");

    expect([...focusedIndexes(model!, { start: 90, end: 10 })]).toEqual([1]);
  });
});
