<script lang="ts">
  /**
   * Trajectory: the session log as an inspectable ledger.
   *
   * Reads the recorded log rather than the run stream. The agent appends an
   * entry when a message commits, so this refetches on commit boundaries — a
   * few file reads per turn — instead of running a second reducer beside the
   * chat transcript's. A partial assistant message is not yet a log entry and
   * therefore not yet a row.
   */
  import { t } from "$lib/i18n";
  import Spinner from "$lib/components/ui/Spinner.svelte";
  import { agentRunStore } from "$lib/states/agentRun.svelte";
  import { agentTrajectoryStore } from "$lib/states/agentTrajectory.svelte";
  import type { AgentSession } from "$lib/types";
  import TrajectoryToolbar from "./TrajectoryToolbar.svelte";
  import TrajectoryOverview from "./TrajectoryOverview.svelte";
  import TrajectoryLedger from "./TrajectoryLedger.svelte";
  import TrajectoryInspector from "./TrajectoryInspector.svelte";
  import { projectTrajectory, searchTrajectory, type TrajectoryRecord } from "./model";
  import { deriveTimeline, focusedIndexes, type TrajectoryTimeRange } from "./timeline";

  interface Props {
    session: AgentSession;
  }

  let { session }: Props = $props();

  const sessionId = $derived(session.id);
  const logState = $derived(agentTrajectoryStore.stateFor(sessionId));
  const runState = $derived(agentRunStore.runStateFor(sessionId));

  // Committed messages are the log's own append boundary, so the count is the
  // cheapest honest signal that the file grew.
  const committedCount = $derived(runState.messages.length);

  $effect(() => {
    const id = sessionId;
    if (!id) {
      return;
    }
    void agentTrajectoryStore.load(id);
  });

  // Refetch when the run commits (or finishes). Debounced: a turn can commit an
  // assistant message and several tool results within a few hundred ms, and one
  // read afterwards shows all of them.
  $effect(() => {
    const id = sessionId;
    const count = committedCount;
    const running = runState.isRunning;
    if (!id || !logState.hydrated) {
      return;
    }
    // Referenced so the effect re-runs on either signal.
    void count;
    void running;
    const timer = setTimeout(() => {
      void agentTrajectoryStore.refresh(id);
    }, 250);
    return () => clearTimeout(timer);
  });

  let byDuration = $state(true);
  let search = $state("");
  let selectedId = $state<string | null>(null);
  let focus = $state<TrajectoryTimeRange | null>(null);
  let collapsedTurns = $state<Set<number>>(new Set());
  let collapsedSteps = $state<Set<string>>(new Set());

  // Everything here describes one session's log; switching sessions must not
  // carry a selection or a fold set into a different ledger.
  let viewedSessionId = "";
  $effect(() => {
    if (viewedSessionId !== sessionId) {
      viewedSessionId = sessionId;
      search = "";
      selectedId = null;
      focus = null;
      collapsedTurns = new Set();
      collapsedSteps = new Set();
    }
  });

  const projection = $derived.by(() => {
    const log = logState.log;
    if (!log) {
      return null;
    }
    return projectTrajectory(log, {
      systemPrompt: session.systemPrompt,
      provider: session.providerId,
      model: session.modelId,
      tools: session.enabledTools,
    });
  });

  const records = $derived(projection?.records ?? []);
  const hasTiming = $derived(projection?.hasTiming ?? false);

  // The overview keeps the whole domain while a focus is active, so the
  // selection can be resized or cleared without losing orientation.
  const timeline = $derived(
    deriveTimeline(records, byDuration && hasTiming ? "duration" : "sequence"),
  );

  const focusedSet = $derived(
    focus && timeline ? focusedIndexes(timeline, focus) : null,
  );

  const visibleRecords = $derived.by(() => {
    const searched = searchTrajectory(records, search);
    if (!focusedSet) {
      return searched;
    }
    return searched.filter((record) => focusedSet.has(record.index));
  });

  const filtered = $derived(search.trim() !== "" || focusedSet !== null);

  const selectedRecord = $derived(
    selectedId === null
      ? null
      : (records.find((record) => record.id === selectedId) ?? null),
  );

  const allTurnsCollapsed = $derived(
    (projection?.turns.length ?? 0) > 0 &&
      collapsedTurns.size === projection?.turns.length,
  );

  const stepIds = $derived(
    records
      .filter((record) => record.detail.kind === "assistant" && record.detail.toolCallCount > 0)
      .map((record) => record.id),
  );

  const allCallsCollapsed = $derived(
    stepIds.length > 0 && collapsedSteps.size === stepIds.length,
  );

  function toggleAllTurns() {
    collapsedTurns = allTurnsCollapsed
      ? new Set()
      : new Set(projection?.turns.map((bucket) => bucket.turn) ?? []);
  }

  function toggleAllCalls() {
    collapsedSteps = allCallsCollapsed ? new Set() : new Set(stepIds);
  }

  function toggleTurn(turn: number) {
    const next = new Set(collapsedTurns);
    if (!next.delete(turn)) {
      next.add(turn);
    }
    collapsedTurns = next;
  }

  function toggleStep(recordId: string) {
    const next = new Set(collapsedSteps);
    if (!next.delete(recordId)) {
      next.add(recordId);
    }
    collapsedSteps = next;
  }

  /**
   * Select a record and make sure the ledger can actually show it.
   *
   * Selecting means "show me this", but a selection can name a record the
   * active search or interval filter is hiding — a timeline bar outside the
   * focused range, or a tool call's link back to the request that issued it.
   * Dropping the filter is the only way that click reads as anything at all;
   * an ordinary row click targets a visible row, so nothing changes there.
   */
  function revealRecord(id: string) {
    if (!visibleRecords.some((record) => record.id === id)) {
      search = "";
      focus = null;
    }
    selectedId = id;
  }

  // Idempotent: clicking the row you are already inspecting must not close the
  // panel, or a double-click reads as "nothing happened". Dismissal is the
  // inspector's own control.
  function selectRecord(record: TrajectoryRecord) {
    revealRecord(record.id);
  }

  function selectByIndex(index: number) {
    const target = records.find((record) => record.index === index);
    if (target) {
      revealRecord(target.id);
    }
  }
</script>

<div class="trajectory-view flex-1 flex flex-col min-h-0">
  {#if !logState.hydrated && logState.loading}
    <div class="flex-1 flex items-center justify-center">
      <Spinner size={24} />
    </div>
  {:else if !logState.hydrated && logState.error}
    <div class="flex-1 flex flex-col items-center justify-center gap-2 px-6">
      <p class="text-[13px] text-base-content">
        {t("trajectory.ledger.loadFailed")}
      </p>
      <p class="text-[12px] text-ink-tertiary text-center break-words">
        {logState.error}
      </p>
    </div>
  {:else}
    <TrajectoryToolbar
      {byDuration}
      onByDurationChange={(value) => (byDuration = value)}
      turnsCollapsed={allTurnsCollapsed}
      onToggleTurns={toggleAllTurns}
      callsCollapsed={allCallsCollapsed}
      onToggleCalls={toggleAllCalls}
      {search}
      onSearchChange={(value) => (search = value)}
      totals={projection?.totals ?? {
        durationMs: 0,
        turns: 0,
        requests: 0,
        toolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        cost: 0,
      }}
      {hasTiming}
      isRunning={runState.isRunning}
    />

    <TrajectoryOverview
      model={timeline}
      {focus}
      onFocusChange={(value) => (focus = value)}
      selectedIndex={selectedRecord?.index ?? null}
      onSelect={selectByIndex}
    />

    {#if !hasTiming && records.length > 0}
      <p
        class="shrink-0 px-3 py-1 text-[11px] text-ink-tertiary border-b border-hairline"
      >
        {t("trajectory.ledger.noTiming")}
      </p>
    {/if}

    <div class="flex-1 flex min-h-0">
      <TrajectoryLedger
        records={visibleRecords}
        turns={projection?.turns ?? []}
        {selectedId}
        onSelect={selectRecord}
        {collapsedTurns}
        onToggleTurn={toggleTurn}
        {collapsedSteps}
        onToggleStep={toggleStep}
        {filtered}
      />

      {#if selectedRecord}
        <TrajectoryInspector
          record={selectedRecord}
          onClose={() => (selectedId = null)}
          onNavigate={revealRecord}
          {hasTiming}
        />
      {/if}
    </div>
  {/if}
</div>
