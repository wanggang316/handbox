import { describe, expect, it } from "vitest";
import { formatDuration, projectTrajectory, searchTrajectory } from "./model";
import type {
  AgentMessage,
  SessionLog,
  SessionLogEntry,
} from "$lib/types/agentSession";

/** A log entry wrapping `message`, completing `durationMs` after it started. */
function messageEntry(
  id: string,
  message: AgentMessage,
  durationMs = 0,
): SessionLogEntry {
  return {
    kind: "message",
    id,
    message,
    timestamp: message.timestamp + durationMs,
  };
}

function user(text: string, timestamp: number): AgentMessage {
  return { role: "user", content: text, timestamp };
}

function assistant(
  timestamp: number,
  content: Extract<AgentMessage, { role: "assistant" }>["content"],
): AgentMessage {
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: "openai",
    model: "gpt-4o",
    usage: {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.5 },
    },
    stopReason: "stop",
    timestamp,
  };
}

function toolResult(
  callId: string,
  text: string,
  timestamp: number,
  isError = false,
): AgentMessage {
  return {
    role: "toolResult",
    toolCallId: callId,
    toolName: "read",
    content: [{ type: "text", text }],
    isError,
    timestamp,
  };
}

function logOf(
  entries: SessionLogEntry[],
  overrides: Partial<SessionLog> = {},
) {
  return {
    sessionId: "s-1",
    fromLogFile: true,
    entries,
    ...overrides,
  } satisfies SessionLog;
}

/** One user turn, one assistant step issuing a tool call, and its result. */
function twoStepLog(): SessionLog {
  return logOf([
    messageEntry("m-1", user("hello", 1_000)),
    messageEntry(
      "m-2",
      assistant(1_010, [
        { type: "text", text: "looking" },
        {
          type: "toolcall",
          id: "call-1",
          name: "read",
          arguments: { path: "a.txt" },
        },
      ]),
      2_000,
    ),
    messageEntry("m-3", toolResult("call-1", "file body", 3_100), 20),
    messageEntry(
      "m-4",
      assistant(3_200, [{ type: "text", text: "done" }]),
      800,
    ),
  ]);
}

describe("projectTrajectory", () => {
  it("folds a tool result into its call rather than a row of its own", () => {
    const { records } = projectTrajectory(twoStepLog());

    expect(records.map((record) => record.kind)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
    const tool = records[2];
    expect(tool.detail).toMatchObject({
      kind: "tool",
      toolName: "read",
      status: "completed",
    });
    // The name lives in the detail, so the preview is arguments only — the
    // ledger prints the two with different weights.
    expect(tool.preview).toBe('{"path":"a.txt"}');
    expect(tool.resultPreview).toBe("file body");
    // The call hangs under the assistant record that issued it, so folding a
    // step can find its calls without parsing ids.
    expect(tool.parentId).toBe(records[1].id);
  });

  it("derives an assistant duration from start and completion", () => {
    const { records } = projectTrajectory(twoStepLog());

    // 1_010 started, entry written 2_000 later.
    expect(records[1].durationMs).toBe(2_000);
  });

  it("starts a tool call when its issuing message completed", () => {
    const { records } = projectTrajectory(twoStepLog());

    // The assistant completed at 3_010; the result entry landed at 3_120.
    expect(records[2].startedAt).toBe(3_010);
    expect(records[2].durationMs).toBe(110);
  });

  it("reports no duration when the log carries no completion times", () => {
    const log = twoStepLog();
    const { records, hasTiming } = projectTrajectory({
      ...log,
      fromLogFile: false,
    });

    expect(hasTiming).toBe(false);
    expect(records[1].durationMs).toBeNull();
    expect(records[2].durationMs).toBeNull();
  });

  it("leaves a call with no recorded result pending, not completed", () => {
    const log = logOf([
      messageEntry("m-1", user("go", 1_000)),
      messageEntry(
        "m-2",
        assistant(1_010, [
          {
            type: "toolcall",
            id: "call-x",
            name: "read",
            arguments: {},
          },
        ]),
        50,
      ),
    ]);

    const tool = projectTrajectory(log).records[2];

    expect(tool.detail).toMatchObject({ status: "pending" });
    expect(tool.durationMs).toBeNull();
  });

  it("opens a turn at every user message and numbers steps inside it", () => {
    const log = logOf([
      messageEntry("m-1", user("first", 1_000)),
      messageEntry("m-2", assistant(1_100, [{ type: "text", text: "a" }]), 10),
      messageEntry("m-3", assistant(1_200, [{ type: "text", text: "b" }]), 10),
      messageEntry("m-4", user("second", 2_000)),
      messageEntry("m-5", assistant(2_100, [{ type: "text", text: "c" }]), 10),
    ]);

    const { records, turns, totals } = projectTrajectory(log);

    expect(turns.map((bucket) => bucket.turn)).toEqual([1, 2]);
    expect(records.map((record) => [record.turn, record.step])).toEqual([
      [1, null],
      [1, 1],
      [1, 2],
      [2, null],
      [2, 1],
    ]);
    // Requests are numbered across the whole log, steps within their turn.
    expect(records[4].request).toBe(3);
    expect(totals.turns).toBe(2);
    expect(totals.requests).toBe(3);
  });

  it("keeps the system prompt out of the first turn", () => {
    const { records, turns } = projectTrajectory(twoStepLog(), {
      systemPrompt: "You are helpful",
    });

    expect(records[0]).toMatchObject({ kind: "system", turn: 0 });
    expect(turns[0]).toMatchObject({ turn: 1, startIndex: 1 });
  });

  it("marks entries before the compaction boundary as out of context", () => {
    const log = logOf(
      [
        messageEntry("m-1", user("old", 1_000)),
        messageEntry(
          "m-2",
          assistant(1_100, [{ type: "text", text: "a" }]),
          10,
        ),
        {
          kind: "compaction",
          id: "c-1",
          summary: "digest",
          firstKeptEntryId: "m-3",
          tokensBefore: 4096,
          timestamp: 1_500,
        },
        messageEntry("m-3", user("new", 2_000)),
      ],
      { contextStartEntryId: "m-3" },
    );

    const { records } = projectTrajectory(log);

    expect(records.map((record) => record.inContext)).toEqual([
      false,
      false,
      true,
      true,
    ]);
    expect(records[2].kind).toBe("compaction");
  });

  it("keeps injected context out of the turn count and inside the turn it applies to", () => {
    const log = logOf([
      messageEntry("m-1", user("first", 1_000)),
      messageEntry("m-2", assistant(1_100, [{ type: "text", text: "a" }]), 10),
      messageEntry(
        "m-3",
        user(
          '<extension-context extension="hook-rules">\nversion is 0.4.4\n</extension-context>',
          2_000,
        ),
      ),
      messageEntry("m-4", user("second", 2_010)),
      messageEntry("m-5", assistant(2_100, [{ type: "text", text: "b" }]), 10),
    ]);

    const { records, totals } = projectTrajectory(log);

    // Two exchanges, not three: the injection is part of the second.
    expect(totals.turns).toBe(2);
    expect(records.map((record) => [record.kind, record.turn])).toEqual([
      ["user", 1],
      ["assistant", 1],
      ["context", 2],
      ["user", 2],
      ["assistant", 2],
    ]);
    // The wrappers exist to attribute the text, so they become the source
    // rather than staying in the body.
    expect(records[2].detail).toEqual({
      kind: "context",
      text: "version is 0.4.4",
      sources: ["hook-rules"],
    });
    expect(records[2].preview).toBe("version is 0.4.4");
  });

  it("treats a prompt that merely mentions the wrapper as the user's own", () => {
    const log = logOf([
      messageEntry(
        "m-1",
        user(
          'why does <extension-context extension="x">hi</extension-context> show up?',
          1_000,
        ),
      ),
    ]);

    expect(projectTrajectory(log).records[0].kind).toBe("user");
  });

  it("still shows an injection the run never got to use", () => {
    const log = logOf([
      messageEntry(
        "m-1",
        user('<extension-context extension="x">note</extension-context>', 1_000),
      ),
    ]);

    const { records } = projectTrajectory(log);

    expect(records.map((record) => record.kind)).toEqual(["context"]);
  });

  it("falls back to the compaction's position when its kept-entry id names nothing", () => {
    // The agent writes a synthetic marker ("compaction_<millis>") rather than
    // an existing entry id, so the name resolves to no entry at all. Read
    // literally, every record would report as dropped from the context.
    const log = logOf(
      [
        messageEntry("m-1", user("old", 1_000)),
        {
          kind: "compaction",
          id: "c-1",
          summary: "digest",
          firstKeptEntryId: "compaction_1770000000000",
          tokensBefore: null,
          timestamp: 1_500,
        },
        messageEntry("m-2", user("new", 2_000)),
        messageEntry("m-3", assistant(2_100, [{ type: "text", text: "a" }]), 10),
      ],
      { contextStartEntryId: "compaction_1770000000000" },
    );

    const { records } = projectTrajectory(log);

    expect(records.map((record) => [record.kind, record.inContext])).toEqual([
      ["user", false],
      ["compaction", true],
      ["user", true],
      ["assistant", true],
    ]);
  });

  it("flags an errored tool result", () => {
    const log = logOf([
      messageEntry("m-1", user("go", 1_000)),
      messageEntry(
        "m-2",
        assistant(1_010, [
          { type: "toolcall", id: "call-1", name: "read", arguments: {} },
        ]),
        10,
      ),
      messageEntry("m-3", toolResult("call-1", "boom", 1_100, true)),
    ]);

    const tool = projectTrajectory(log).records[2];

    expect(tool.isError).toBe(true);
    expect(tool.detail).toMatchObject({ status: "error" });
  });
});

describe("formatDuration", () => {
  it("scales the unit to the magnitude", () => {
    expect(formatDuration(9)).toBe("9 ms");
    expect(formatDuration(7_680)).toBe("7.68 s");
    expect(formatDuration(2_428_490)).toBe("40m 28s");
    expect(formatDuration(5_400_000)).toBe("1h 30m");
  });

  it("shows an unknown duration as unknown, not zero", () => {
    expect(formatDuration(null)).toBe("—");
  });
});

describe("searchTrajectory", () => {
  it("matches tool names, arguments and results", () => {
    const { records } = projectTrajectory(twoStepLog());

    expect(searchTrajectory(records, "a.txt").map((r) => r.kind)).toEqual([
      "tool",
    ]);
    expect(searchTrajectory(records, "FILE BODY").map((r) => r.kind)).toEqual([
      "tool",
    ]);
  });

  it("returns the input untouched for an empty query", () => {
    const { records } = projectTrajectory(twoStepLog());

    expect(searchTrajectory(records, "  ")).toBe(records);
  });
});
