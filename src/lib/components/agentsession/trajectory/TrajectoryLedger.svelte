<script lang="ts">
  /**
   * The ledger: one dense row per record, in recorded order.
   *
   * Kind and content are the only two columns. Durations and token counts live
   * in the inspector instead, so content keeps the available width — a row that
   * shows nothing but a truncated first word is not worth its height.
   *
   * Structure lives in a narrow left gutter rather than in rows of its own: a
   * turn opens with a heavier rule and prints its id there, a continuous rail
   * ties its records together, and each model request marks the rail with a
   * point. Spending a full row on every boundary would cost a third of the
   * visible records in a tool-heavy session.
   */
  import { t } from "$lib/i18n";
  import type { TrajectoryRecord, TrajectoryTurn } from "./model";

  interface Props {
    records: readonly TrajectoryRecord[];
    turns: readonly TrajectoryTurn[];
    selectedId: string | null;
    onSelect: (record: TrajectoryRecord) => void;
    /** Turns whose rows are folded away, by turn number. */
    collapsedTurns: ReadonlySet<number>;
    onToggleTurn: (turn: number) => void;
    /** Assistant records whose tool calls are folded away, by record id. */
    collapsedSteps: ReadonlySet<string>;
    onToggleStep: (recordId: string) => void;
    /**
     * A search or interval filter is active. Folding is suspended while it is:
     * hiding a row the user just searched for would be a trap.
     */
    filtered: boolean;
  }

  let {
    records,
    turns,
    selectedId,
    onSelect,
    collapsedTurns,
    onToggleTurn,
    collapsedSteps,
    onToggleStep,
    filtered,
  }: Props = $props();

  type Row =
    | { type: "record"; record: TrajectoryRecord; opensTurn: boolean }
    | { type: "folded"; turn: number; steps: number; calls: number };

  const turnsByNumber = $derived(
    new Map(turns.map((bucket) => [bucket.turn, bucket])),
  );

  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    let openTurn = -1;
    let foldedTurn: number | null = null;

    for (const record of records) {
      const opensTurn = record.turn !== openTurn && record.turn >= 1;
      if (record.turn !== openTurn) {
        openTurn = record.turn;
        foldedTurn = null;
      }

      if (foldedTurn === record.turn) {
        continue;
      }

      if (!filtered && collapsedTurns.has(record.turn)) {
        // A folded turn keeps its opening record for orientation and replaces
        // the rest with what it contained.
        const bucket = turnsByNumber.get(record.turn);
        out.push({ type: "record", record, opensTurn });
        out.push({
          type: "folded",
          turn: record.turn,
          steps: bucket?.stepCount ?? 0,
          calls: bucket?.toolCallCount ?? 0,
        });
        foldedTurn = record.turn;
        continue;
      }

      if (
        !filtered &&
        record.parentId !== null &&
        collapsedSteps.has(record.parentId)
      ) {
        continue;
      }

      out.push({ type: "record", record, opensTurn });
    }
    return out;
  });

  const KIND_LABEL: Record<TrajectoryRecord["kind"], string> = {
    system: "SYSTEM",
    user: "USER",
    context: "CONTEXT",
    assistant: "ASSISTANT",
    tool: "TOOL",
    compaction: "COMPACTED",
    modelChange: "MODEL",
    thinkingLevelChange: "THINKING",
  };

  /**
   * Kind hue. Failure is the one thing allowed to override it: a red badge
   * means the operation failed, never that it is a particular kind.
   */
  function kindColor(record: TrajectoryRecord): string {
    if (record.isError) return "var(--color-error)";
    if (record.kind === "tool") return "var(--trj-tool)";
    if (record.kind === "assistant") return "var(--trj-model)";
    if (record.kind === "user") return "var(--trj-user)";
    if (record.kind === "context") return "var(--trj-context)";
    if (record.kind === "system") return "var(--trj-system)";
    return "var(--trj-marker)";
  }

  /** How many tool calls a given assistant record issued, for its fold control. */
  function callsUnder(record: TrajectoryRecord): number {
    return record.detail.kind === "assistant" ? record.detail.toolCallCount : 0;
  }

  let scroller = $state<HTMLElement | null>(null);

  // A selection can arrive from outside the ledger — a timeline bar, or a tool
  // call's link to the request that issued it — and that record is usually off
  // screen. `nearest` scrolls the minimum needed, so selecting a row that is
  // already visible (the ordinary click) stays perfectly still.
  $effect(() => {
    const id = selectedId;
    if (!id || !scroller) {
      return;
    }
    const row = scroller.querySelector<HTMLElement>(
      `[data-record-id="${CSS.escape(id)}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
  });
</script>

<div
  bind:this={scroller}
  class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
>
  {#if rows.length === 0}
    <div class="px-4 py-10 text-center text-[13px] text-ink-tertiary">
      {filtered ? t("trajectory.ledger.noMatch") : t("trajectory.ledger.empty")}
    </div>
  {:else}
    {#each rows as row (row.type === "record" ? row.record.id : `folded-${row.turn}`)}
      {#if row.type === "folded"}
        <div class="flex items-stretch">
          <span class="w-14 shrink-0 relative" aria-hidden="true">
            <span class="absolute right-0 top-0 bottom-0 w-px bg-hairline"
            ></span>
          </span>
          <button
            type="button"
            class="flex-1 min-w-0 h-6 pl-3 pr-3 flex items-center gap-1.5 text-left font-mono text-[10px] text-ink-tertiary hover:text-base-content transition-colors"
            onclick={() => onToggleTurn(row.turn)}
          >
            <span aria-hidden="true">⊞</span>
            {t("trajectory.ledger.folded", {
              steps: row.steps,
              calls: row.calls,
            })}
          </button>
        </div>
      {:else}
        {@const record = row.record}
        {@const selected = selectedId === record.id}
        {@const hue = kindColor(record)}
        <div
          data-record-id={record.id}
          class="group flex items-stretch border-b border-hairline/50 {row.opensTurn
            ? 'border-t border-hairline-strong/60'
            : ''} {selected
            ? 'bg-primary/12'
            : 'hover:bg-base-200/70'} {record.inContext ? '' : 'opacity-50'}"
        >
          <!-- Gutter: turn id, the rail that ties a turn's records together,
               and a point per model request. -->
          <div class="w-14 shrink-0 relative flex items-center justify-end pr-2">
            {#if row.opensTurn}
              <button
                type="button"
                class="font-mono text-[10px] leading-none text-ink-tertiary hover:text-base-content transition-colors"
                aria-expanded={!collapsedTurns.has(record.turn)}
                title={collapsedTurns.has(record.turn)
                  ? t("trajectory.toolbar.expandTurns")
                  : t("trajectory.toolbar.collapseTurns")}
                onclick={() => onToggleTurn(record.turn)}
              >
                {t("trajectory.ledger.turn", { turn: record.turn })}
              </button>
            {/if}
            <span
              class="absolute right-0 top-0 bottom-0 w-px bg-hairline"
              aria-hidden="true"
            ></span>
            {#if record.request !== null}
              <span
                class="absolute -right-[2px] top-1/2 -translate-y-1/2 size-[5px] rounded-full bg-hairline-strong"
                aria-hidden="true"
              ></span>
            {/if}
          </div>

          <button
            type="button"
            class="flex-1 min-w-0 flex items-center gap-2 pl-3 pr-3 py-[3px] text-left"
            aria-current={selected ? "true" : undefined}
            onclick={() => onSelect(record)}
          >
            <span class="shrink-0 w-[70px] flex justify-end">
              <span
                class="inline-flex items-center h-[15px] px-[5px] rounded-[3px] font-mono text-[9px] leading-none tracking-[0.06em] uppercase"
                style="color: {hue}; background: color-mix(in oklch, {hue} 15%, transparent);"
              >
                {KIND_LABEL[record.kind]}
              </span>
            </span>

            <span class="flex-1 min-w-0 truncate text-[12.5px] leading-5">
              {#if record.kind === "system"}
                <span class="text-base-content"
                  >{t("trajectory.ledger.systemPrompt")}</span
                >
                <span class="ml-2 text-ink-tertiary">{record.preview}</span>
              {:else if record.kind === "tool"}
                <!-- Tool rows are machine data end to end: the call, then its
                     result after the arrow. -->
                <span class="font-mono text-base-content"
                  >{record.detail.kind === "tool"
                    ? record.detail.toolName
                    : ""}</span
                >
                <span class="ml-1.5 font-mono text-ink-tertiary"
                  >{record.preview}</span
                >
                {#if record.resultPreview}
                  <span
                    class="ml-2 font-mono {record.isError
                      ? 'text-error/80'
                      : 'text-ink-subtle'}"
                  >
                    → {record.resultPreview}
                  </span>
                {/if}
              {:else}
                <span
                  class={record.preview
                    ? "text-base-content"
                    : "text-ink-tertiary"}
                >
                  {record.preview || "—"}
                </span>
              {/if}
            </span>

            {#if !record.inContext}
              <span
                class="shrink-0 font-mono text-[9px] text-ink-tertiary"
                title={t("trajectory.ledger.outOfContext")}>⊘</span
              >
            {/if}
          </button>

          {#if callsUnder(record) > 0 && !filtered}
            <button
              type="button"
              class="shrink-0 w-7 flex items-center justify-center font-mono text-[10px] text-ink-tertiary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-base-content transition-opacity"
              aria-expanded={!collapsedSteps.has(record.id)}
              aria-label={collapsedSteps.has(record.id)
                ? t("trajectory.toolbar.expandCalls")
                : t("trajectory.toolbar.collapseCalls")}
              onclick={() => onToggleStep(record.id)}
            >
              {collapsedSteps.has(record.id) ? "⊞" : "⊟"}
            </button>
          {/if}
        </div>
      {/if}
    {/each}
  {/if}
</div>
