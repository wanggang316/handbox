<script lang="ts">
  /**
   * The ledger: one dense row per record, in recorded order.
   *
   * Kind and content are the only two columns. Durations and token counts live
   * in the inspector instead, so content keeps the available width — a row that
   * shows nothing but a truncated first word is not worth its height.
   *
   * Turn boundaries are a heavier rule plus a left rail rather than a card per
   * turn, which would spend most of the viewport on repeated chrome.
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
    | { type: "turn"; turn: number }
    | { type: "record"; record: TrajectoryRecord }
    | { type: "folded"; turn: number; steps: number; calls: number };

  const turnsByNumber = $derived(
    new Map(turns.map((bucket) => [bucket.turn, bucket])),
  );

  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    let openTurn = -1;
    let foldedTurn: number | null = null;

    for (const record of records) {
      if (record.turn !== openTurn) {
        openTurn = record.turn;
        foldedTurn = null;
        if (record.turn >= 1) {
          out.push({ type: "turn", turn: record.turn });
        }
      }

      if (foldedTurn === record.turn) {
        continue;
      }

      if (!filtered && collapsedTurns.has(record.turn)) {
        // A folded turn keeps its opening record for orientation and replaces
        // the rest with what it contained.
        const bucket = turnsByNumber.get(record.turn);
        out.push({ type: "record", record });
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

      out.push({ type: "record", record });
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

  function kindColor(kind: TrajectoryRecord["kind"]): string {
    if (kind === "tool") return "var(--trj-tool)";
    if (kind === "assistant") return "var(--trj-model)";
    if (kind === "user") return "var(--trj-user)";
    if (kind === "context") return "var(--trj-context)";
    if (kind === "system") return "var(--trj-system)";
    return "var(--trj-marker)";
  }

  /** How many tool calls a given assistant record issued, for its fold control. */
  function callsUnder(record: TrajectoryRecord): number {
    return record.detail.kind === "assistant"
      ? record.detail.toolCallCount
      : 0;
  }
</script>

<div class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
  {#if rows.length === 0}
    <div class="px-4 py-10 text-center text-[13px] text-ink-tertiary">
      {filtered ? t("trajectory.ledger.noMatch") : t("trajectory.ledger.empty")}
    </div>
  {:else}
    {#each rows as row (row.type === "record" ? row.record.id : `${row.type}-${row.turn}`)}
      {#if row.type === "turn"}
        <button
          type="button"
          class="w-full flex items-center gap-2 pl-3 pr-4 h-6 border-t border-hairline-strong/70 text-left text-ink-tertiary hover:text-base-content transition-colors"
          aria-expanded={!collapsedTurns.has(row.turn)}
          onclick={() => onToggleTurn(row.turn)}
        >
          <span class="font-mono text-[10px]"
            >{t("trajectory.ledger.turn", { turn: row.turn })}</span
          >
          <span class="flex-1 h-px bg-hairline"></span>
        </button>
      {:else if row.type === "folded"}
        <button
          type="button"
          class="w-full flex items-center gap-2 pl-[76px] pr-4 h-6 text-left font-mono text-[10px] text-ink-tertiary hover:text-base-content transition-colors"
          onclick={() => onToggleTurn(row.turn)}
        >
          ⊞ {t("trajectory.ledger.folded", {
            steps: row.steps,
            calls: row.calls,
          })}
        </button>
      {:else}
        {@const record = row.record}
        <div
          class="group flex items-stretch border-b border-hairline/60 {selectedId ===
          record.id
            ? 'bg-primary/8'
            : 'hover:bg-base-200/60'} {record.inContext ? '' : 'opacity-55'}"
        >
          <!-- Left rail: continuous inside a turn, so the exchange reads as one
               unit without a card around it. -->
          <span
            class="w-3 shrink-0 border-r border-hairline/60"
            aria-hidden="true"
          ></span>

          <button
            type="button"
            class="flex-1 min-w-0 flex items-center gap-2 pl-2 pr-3 py-1 text-left"
            aria-current={selectedId === record.id ? "true" : undefined}
            onclick={() => onSelect(record)}
          >
            <span
              class="shrink-0 w-[68px] font-mono text-[9px] tracking-[0.08em] uppercase text-right"
              style="color: {record.isError
                ? 'var(--color-error)'
                : kindColor(record.kind)};"
            >
              {KIND_LABEL[record.kind]}
            </span>

            <span
              class="flex-1 min-w-0 truncate text-[12.5px] leading-5 {record.kind ===
              'tool'
                ? 'font-mono'
                : ''} {record.preview ? 'text-base-content' : 'text-ink-tertiary'}"
            >
              {#if record.kind === "system"}
                <span class="text-ink-subtle"
                  >{t("trajectory.ledger.systemPrompt")}</span
                >
                <span class="ml-2 text-ink-tertiary">{record.preview}</span>
              {:else}
                {record.preview || "—"}
              {/if}
              {#if record.resultPreview}
                <span class="ml-2 text-ink-tertiary">
                  → {record.resultPreview}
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
