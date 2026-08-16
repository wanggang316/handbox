import { describe, expect, it } from "vitest";
import { projectTrajectory, searchTrajectory } from "./model";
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
