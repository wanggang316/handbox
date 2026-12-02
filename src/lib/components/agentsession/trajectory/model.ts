/**
 * Projects a session log into the Trajectory ledger.
 *
 * The log is the recorded history; this module turns it into the rows, turns
 * and per-request facts the view renders. Two rules hold throughout:
 *
 *  - Nothing is fabricated. A duration is `null` unless both ends were
 *    recorded, and a legacy log (`fromLogFile: false`) has no completion times
 *    at all, so every duration in it stays `null`.
 *  - Identity is the log entry id, not a position, so selection and folding
 *    survive a refetch that appended new entries.
 */

import type {
  AgentMessage,
  AssistantMessage,
  ImageContent,
  SessionLog,
  SessionLogEntry,
  StopReason,
  ToolResultContent,
  Usage,
} from "$lib/types/agentSession";

/** Closed set of ledger record kinds. */
export type TrajectoryRecordKind =
  | "system"
  | "user"
  | "context"
  | "assistant"
  | "tool"
  | "compaction"
  | "modelChange"
  | "thinkingLevelChange";

/** A tool call's outcome. `pending` means the log holds no result for it. */
export type TrajectoryToolStatus = "completed" | "error" | "pending";

/** Per-kind facts the inspector reads; the ledger row itself needs none of it. */
export type TrajectoryDetail =
  | {
      kind: "system";
      prompt: string;
      provider?: string;
      model?: string;
      tools: string[];
    }
  | { kind: "user"; text: string; images: ImageContent[] }
  | {
      kind: "context";
      /** The contributed text, with its attribution wrappers removed. */
      text: string;
      /** Extensions that contributed, in the order they were wrapped. */
      sources: string[];
    }
  | {
      kind: "assistant";
      text: string;
      thinking: string;
      toolCallCount: number;
      api: string;
      provider: string;
      model: string;
      responseModel?: string;
      responseId?: string;
      stopReason: StopReason;
      usage: Usage;
      errorMessage?: string;
    }
  | {
      kind: "tool";
      toolName: string;
      callId: string;
      args: unknown;
      result: ToolResultContent[] | null;
      status: TrajectoryToolStatus;
    }
  | { kind: "compaction"; summary: string; tokensBefore: number | null }
  | { kind: "modelChange"; provider: string; modelId: string }
  | { kind: "thinkingLevelChange"; thinkingLevel: string };

/** One row of the ledger. */
export interface TrajectoryRecord {
  /** Stable across refetches: the log entry id, suffixed by call id for tools. */
  id: string;
  /** 1-based ledger position, shown as `#N`. */
  index: number;
  kind: TrajectoryRecordKind;
  /**
   * 1-based turn; a turn opens at every user message. `0` is the preamble —
   * whatever precedes the first exchange, such as the system prompt.
   */
  turn: number;
  /** 1-based model request inside the turn; null for non-assistant records. */
  step: number | null;
  /** 1-based model request across the whole log; null for non-assistant records. */
  request: number | null;
  /**
   * The record this one hangs under: a tool call's issuing assistant record.
   * Null for top-level records. Drives per-step call folding.
   */
  parentId: string | null;
  /** Single-line ledger summary. */
  preview: string;
  /** Tool records only: the result summary shown after the arrow. */
  resultPreview: string;
  /** Start of the operation (epoch ms), or null when unrecorded. */
  startedAt: number | null;
  /** Own duration in ms, or null when either end is unrecorded. */
  durationMs: number | null;
  isError: boolean;
  /** Whether the entry is still inside the model's context. */
  inContext: boolean;
  /** Lowercased haystack for the ledger search box. */
  searchText: string;
  /** The source payload, shown verbatim on the inspector's Raw tab. */
  raw: unknown;
  detail: TrajectoryDetail;
}

/** One turn's span in the ledger, used for separators and folding. */
export interface TrajectoryTurn {
  turn: number;
  /** Index into `records` of the turn's first row. */
  startIndex: number;
  recordCount: number;
  stepCount: number;
  toolCallCount: number;
}

/** Whole-log counters shown in the toolbar. */
export interface TrajectoryTotals {
  /** Summed record durations; excludes the idle time between them. */
  durationMs: number;
  turns: number;
  requests: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
}

export interface TrajectoryProjection {
  records: TrajectoryRecord[];
  turns: TrajectoryTurn[];
  totals: TrajectoryTotals;
  /** False when the log carries no completion times, so the view can say so. */
  hasTiming: boolean;
}

/** Session facts that are configuration rather than log entries. */
export interface TrajectorySessionContext {
  systemPrompt?: string;
  provider?: string;
  model?: string;
  tools?: string[];
}

/** Ledger previews are single-line; this bounds what reaches the DOM. */
const PREVIEW_LIMIT = 400;

/** Collapse to one line and bound the length; CSS does the visual truncation. */
function singleLine(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > PREVIEW_LIMIT
    ? collapsed.slice(0, PREVIEW_LIMIT)
    : collapsed;
}

function userText(message: Extract<AgentMessage, { role: "user" }>): string {
  if (typeof message.content === "string") {
    return message.content;
  }
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

function userImages(
  message: Extract<AgentMessage, { role: "user" }>,
): ImageContent[] {
  if (typeof message.content === "string") {
    return [];
  }
  return message.content.filter((block) => block.type === "image");
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

function assistantThinking(message: AssistantMessage): string {
  return message.content
    .filter((block) => block.type === "thinking")
    .map((block) => block.thinking)
    .join("");
}

function toolResultText(content: ToolResultContent[] | null): string {
  if (!content) {
    return "";
  }
  return content
    .map((block) => (block.type === "text" ? block.text : "[image]"))
    .join(" ");
}

/**
 * Extension-contributed context rides in on a user-role message whose body is
 * entirely `<extension-context extension="…">…</extension-context>` blocks,
 * placed ahead of the prompt it applies to. Recognizing it keeps injected text
 * from reading as something the user typed — and from opening a turn of its own.
 */
const EXTENSION_CONTEXT =
  /<extension-context\s+extension="([^"]*)"\s*>([\s\S]*?)<\/extension-context>/g;

function extensionContext(
  text: string,
): { sources: string[]; body: string } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("<extension-context") || !trimmed.endsWith(">")) {
    return null;
  }
  const sources: string[] = [];
  const parts: string[] = [];
  let covered = 0;
  for (const match of trimmed.matchAll(EXTENSION_CONTEXT)) {
    // A message that also carries prose outside the wrappers is the user's,
    // not an injection; bail out rather than hide what they wrote.
    if (trimmed.slice(covered, match.index).trim() !== "") {
      return null;
    }
    covered = match.index + match[0].length;
    sources.push(match[1]);
    parts.push(match[2].trim());
  }
  if (sources.length === 0 || trimmed.slice(covered).trim() !== "") {
    return null;
  }
  return { sources, body: parts.join("\n\n") };
}

/** Compact one-line JSON for tool arguments; unserializable args show empty. */
function argsPreview(args: unknown): string {
  if (args === undefined || args === null) {
    return "";
  }
  try {
    return singleLine(JSON.stringify(args));
  } catch {
    return "";
  }
}

/**
 * Where the model's live context begins, as an index into the log.
 *
 * A compaction names the first entry it kept. That name does not always
 * resolve: the agent writes a synthetic marker rather than an existing entry
 * id, in which case the compaction's own position is the honest boundary —
 * everything recorded after it is what the model still sees.
 */
function contextStartIndex(log: SessionLog): number {
  if (log.contextStartEntryId == null) {
    return 0;
  }
  const named = log.entries.findIndex(
    (entry) => entry.id === log.contextStartEntryId,
  );
  if (named >= 0) {
    return named;
  }
  const lastCompaction = log.entries.reduce(
    (found, entry, index) => (entry.kind === "compaction" ? index : found),
    -1,
  );
  return lastCompaction >= 0 ? lastCompaction + 1 : 0;
}

/** A duration is only real when both ends were recorded and ordered. */
function duration(
  startedAt: number | null,
  completedAt: number | null,
): number | null {
  if (startedAt === null || completedAt === null) {
    return null;
  }
  const elapsed = completedAt - startedAt;
  return elapsed >= 0 ? elapsed : null;
}

/**
 * Fold a session log into ledger records.
 *
 * Turns open at every user message: the agent loop's own steps are assistant
 * and toolResult messages, so a user-role message is the only thing that starts
 * a new exchange in this log format.
 *
 * Tool calls are records in their own right, keyed by call id and paired with
 * the toolResult that carries their outcome. Their start is the moment the
 * issuing assistant message completed — the log records no per-call start, and
 * parallel calls in one message therefore share it.
 */
export function projectTrajectory(
  log: SessionLog,
  session: TrajectorySessionContext = {},
): TrajectoryProjection {
  const records: TrajectoryRecord[] = [];
  const turns: TrajectoryTurn[] = [];
  const hasTiming = log.fromLogFile;

  // Result lookup, so a tool call finds its outcome without rescanning the log.
  const results = new Map<
    string,
    { content: ToolResultContent[]; isError: boolean; completedAt: number }
  >();
  for (const entry of log.entries) {
    if (entry.kind === "message" && entry.message.role === "toolResult") {
      results.set(entry.message.toolCallId, {
        content: entry.message.content,
        isError: entry.message.isError,
        completedAt: entry.timestamp,
      });
    }
  }

  let turn = 0;
  let stepInTurn = 0;
  let request = 0;
  const contextStart = contextStartIndex(log);

  const push = (
    record: Omit<TrajectoryRecord, "index" | "turn" | "searchText">,
    searchParts: string[],
  ) => {
    records.push({
      ...record,
      index: records.length + 1,
      turn,
      searchText: searchParts.join(" ").toLowerCase(),
    });
    const bucket = turns[turns.length - 1];
    if (bucket) {
      bucket.recordCount += 1;
    }
  };

  const openTurn = () => {
    turn += 1;
    stepInTurn = 0;
    turns.push({
      turn,
      startIndex: records.length,
      recordCount: 0,
      stepCount: 0,
      toolCallCount: 0,
    });
  };

  const currentTurn = () => turns[turns.length - 1];

  /**
   * Injected context waiting for the turn it was assembled for. Flushed when
   * that turn opens, or at the end of the log if the run never got there.
   */
  const pendingContext: {
    entryId: string;
    message: Extract<AgentMessage, { role: "user" }>;
    timestamp: number;
    inContext: boolean;
    sources: string[];
    body: string;
  }[] = [];

  const flushContext = () => {
    for (const held of pendingContext) {
      push(
        {
          id: held.entryId,
          kind: "context",
          step: null,
          request: null,
          parentId: null,
          preview: singleLine(held.body),
          resultPreview: "",
          startedAt: held.timestamp,
          durationMs: 0,
          isError: false,
          inContext: held.inContext,
          raw: held.message,
          detail: {
            kind: "context",
            text: held.body,
            sources: held.sources,
          },
        },
        [held.body, ...held.sources],
      );
    }
    pendingContext.length = 0;
  };

  /** Compaction, model and thinking-level changes: instantaneous log markers. */
  const pushMarker = (
    entry: Exclude<SessionLogEntry, { kind: "message" }>,
  ): void => {
    if (entry.kind === "compaction") {
      push(
        {
          id: entry.id,
          kind: "compaction",
          step: null,
          request: null,
          parentId: null,
          preview: singleLine(entry.summary),
          resultPreview: "",
          startedAt: entry.timestamp,
          durationMs: 0,
          isError: false,
          inContext: true,
          raw: entry,
          detail: {
            kind: "compaction",
            summary: entry.summary,
            tokensBefore: entry.tokensBefore ?? null,
          },
        },
        [entry.summary],
      );
      return;
    }
    if (entry.kind === "modelChange") {
      const label = `${entry.provider} / ${entry.modelId}`;
      push(
        {
          id: entry.id,
          kind: "modelChange",
          step: null,
          request: null,
          parentId: null,
          preview: label,
          resultPreview: "",
          startedAt: entry.timestamp,
          durationMs: 0,
          isError: false,
          inContext: true,
          raw: entry,
          detail: {
            kind: "modelChange",
            provider: entry.provider,
            modelId: entry.modelId,
          },
        },
        [label],
      );
      return;
    }
    push(
      {
        id: entry.id,
        kind: "thinkingLevelChange",
        step: null,
        request: null,
        parentId: null,
        preview: entry.thinkingLevel,
        resultPreview: "",
        startedAt: entry.timestamp,
        durationMs: 0,
        isError: false,
        inContext: true,
        raw: entry,
        detail: {
          kind: "thinkingLevelChange",
          thinkingLevel: entry.thinkingLevel,
        },
      },
      [entry.thinkingLevel],
    );
  };

  // The system prompt is session configuration rather than a log entry, but it
  // is the first thing the model saw, so it opens the ledger as the preamble.
  if (session.systemPrompt) {
    push(
      {
        id: "system-prompt",
        kind: "system",
        step: null,
        request: null,
        parentId: null,
        preview: singleLine(session.systemPrompt),
        resultPreview: "",
        startedAt: null,
        durationMs: null,
        isError: false,
        inContext: true,
        raw: session.systemPrompt,
        detail: {
          kind: "system",
          prompt: session.systemPrompt,
          provider: session.provider,
          model: session.model,
          tools: session.tools ?? [],
        },
      },
      [session.systemPrompt],
    );
  }

  for (const [position, entry] of log.entries.entries()) {
    const inContext = position >= contextStart;

    if (entry.kind !== "message") {
      pushMarker(entry);
      continue;
    }

    const message = entry.message;
    if (message.role === "toolResult") {
      // Outcomes are folded into their call's record, never a row of their own.
      continue;
    }

    if (message.role === "user") {
      const text = userText(message);
      const injected = extensionContext(text);
      if (injected) {
        // Held back rather than pushed here: the injection was assembled for
        // the prompt that follows it, so it belongs inside that turn.
        pendingContext.push({
          entryId: entry.id,
          message,
          timestamp: message.timestamp,
          inContext,
          ...injected,
        });
        continue;
      }
      openTurn();
      flushContext();
      const images = userImages(message);
      push(
        {
          id: entry.id,
          kind: "user",
          step: null,
          request: null,
          parentId: null,
          preview: singleLine(text),
          resultPreview: "",
          startedAt: message.timestamp,
          durationMs: 0,
          isError: false,
          inContext,
          raw: message,
          detail: { kind: "user", text, images },
        },
        [text],
      );
      continue;
    }

    if (turns.length === 0) {
      // A log that opens mid-exchange (the turn's user message was compacted
      // away) still needs a turn to hang its steps on.
      openTurn();
    }
    // An injection with no following prompt still applies to this request.
    flushContext();
    stepInTurn += 1;
    request += 1;

    const text = assistantText(message);
    const thinking = assistantThinking(message);
    const toolCalls = message.content.filter(
      (block) => block.type === "toolcall",
    );
    const completedAt = hasTiming ? entry.timestamp : null;
    const failed =
      message.stopReason === "error" || message.errorMessage !== undefined;

    push(
      {
        id: entry.id,
        kind: "assistant",
        step: stepInTurn,
        request,
        parentId: null,
        preview: singleLine(text || thinking),
        resultPreview: "",
        startedAt: message.timestamp,
        durationMs: duration(message.timestamp, completedAt),
        isError: failed,
        inContext,
        raw: message,
        detail: {
          kind: "assistant",
          text,
          thinking,
          toolCallCount: toolCalls.length,
          api: message.api,
          provider: message.provider,
          model: message.model,
          responseModel: message.responseModel,
          responseId: message.responseId,
          stopReason: message.stopReason,
          usage: message.usage,
          errorMessage: message.errorMessage,
        },
      },
      [text, thinking, message.model, message.provider],
    );
    currentTurn().stepCount += 1;

    for (const call of toolCalls) {
      const result = results.get(call.id) ?? null;
      const resultText = toolResultText(result?.content ?? null);
      push(
        {
          id: `${entry.id}:${call.id}`,
          kind: "tool",
          step: stepInTurn,
          request,
          parentId: entry.id,
          // Arguments only: the ledger prints the tool name from the detail, so
          // repeating it here would force the row to slice it back off.
          preview: argsPreview(call.arguments),
          resultPreview: singleLine(resultText),
          startedAt: completedAt,
          durationMs: duration(completedAt, result?.completedAt ?? null),
          isError: result?.isError ?? false,
          inContext,
          raw: { call, result: result?.content ?? null },
          detail: {
            kind: "tool",
            toolName: call.name,
            callId: call.id,
            args: call.arguments,
            result: result?.content ?? null,
            status: result
              ? result.isError
                ? "error"
                : "completed"
              : "pending",
          },
        },
        [call.name, argsPreview(call.arguments), resultText],
      );
      currentTurn().toolCallCount += 1;
    }
  }

  // A log whose tail is an injection (the run was interrupted before the
  // prompt landed) still shows it rather than dropping it.
  flushContext();

  return { records, turns, totals: totalsOf(records, turns.length), hasTiming };
}

function totalsOf(
  records: readonly TrajectoryRecord[],
  turnCount: number,
): TrajectoryTotals {
  const totals: TrajectoryTotals = {
    durationMs: 0,
    turns: 0,
    requests: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cost: 0,
  };
  for (const record of records) {
    totals.durationMs += record.durationMs ?? 0;
    if (record.kind === "tool") {
      totals.toolCalls += 1;
    }
    if (record.detail.kind === "assistant") {
      totals.requests += 1;
      const usage = record.detail.usage;
      totals.inputTokens += usage?.input ?? 0;
      totals.outputTokens += usage?.output ?? 0;
      totals.cost += usage?.cost?.total ?? 0;
    }
  }
  totals.turns = turnCount;
  return totals;
}

/**
 * Filter records by a free-text query. An empty query returns the input array
 * unchanged, so an unfiltered ledger costs nothing.
 */
export function searchTrajectory(
  records: readonly TrajectoryRecord[],
  query: string,
): readonly TrajectoryRecord[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return records;
  }
  return records.filter((record) => record.searchText.includes(needle));
}

/**
 * A duration at the precision it deserves: `842 ms` for a tool call, `7.68 s`
 * for a request, `40m 28s` for a whole session. `—` when unknown — never `0`,
 * which would read as "instant" rather than "not recorded".
 */
export function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null || !Number.isFinite(milliseconds)) {
    return "—";
  }
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds).toLocaleString("en-US")} ms`;
  }
  const seconds = milliseconds / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(2)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes}m ${Math.round(seconds % 60)}s`;
  }
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Token counts read as machine data, so they keep a thousands separator. */
export function formatTokens(count: number | null | undefined): string {
  if (count === null || count === undefined || !Number.isFinite(count)) {
    return "—";
  }
  return `${Math.round(count).toLocaleString("en-US")} tok`;
}
