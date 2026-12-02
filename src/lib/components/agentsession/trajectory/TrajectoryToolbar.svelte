<script lang="ts">
  /**
   * Trajectory toolbar: timeline projection, whole-ledger folding, and search.
   *
   * The three controls are toggles rather than menus because each has exactly
   * two states, and their labels name what the log records — Duration, Turns,
   * Calls — rather than what the button does.
   */
  import { Clock, Search } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import Spinner from "$lib/components/ui/Spinner.svelte";
  import { formatDuration, type TrajectoryTotals } from "./model";

  interface Props {
    /** Whether the overview lays records out by recorded duration. */
    byDuration: boolean;
    onByDurationChange: (byDuration: boolean) => void;
    turnsCollapsed: boolean;
    onToggleTurns: () => void;
    callsCollapsed: boolean;
    onToggleCalls: () => void;
    search: string;
    onSearchChange: (search: string) => void;
    totals: TrajectoryTotals;
    /** The log has completion times, so durations are meaningful. */
    hasTiming: boolean;
    /** A run is committing new entries into the log right now. */
    isRunning: boolean;
  }

  let {
    byDuration,
    onByDurationChange,
    turnsCollapsed,
    onToggleTurns,
    callsCollapsed,
    onToggleCalls,
    search,
    onSearchChange,
    totals,
    hasTiming,
    isRunning,
  }: Props = $props();

  const buttonClass =
    "h-6 px-1.5 inline-flex items-center gap-1 rounded-md text-[12px] transition-colors";

  // The compression rule rides on this control instead of a standing caption
  // under the overview: while the recorded-duration axis is on, the tooltip
  // both offers the way back and says what the axis is doing.
  const durationTitle = $derived(
    byDuration
      ? `${t("trajectory.toolbar.useEqualWidth")} · ${t("trajectory.overview.compressedHint")}`
      : t("trajectory.toolbar.useActualDuration"),
  );
</script>

<div
  class="shrink-0 flex items-center gap-1 px-3 h-9 border-b border-hairline"
  role="toolbar"
  aria-label={t("trajectory.toolbar.aria")}
>
  <button
    type="button"
    class="{buttonClass} {byDuration
      ? 'bg-base-200 text-base-content'
      : 'text-ink-tertiary hover:text-base-content'}"
    aria-pressed={byDuration}
    disabled={!hasTiming}
    title={durationTitle}
    onclick={() => onByDurationChange(!byDuration)}
  >
    <Clock size={12} />
    {t("trajectory.toolbar.duration")}
  </button>

  <button
    type="button"
    class="{buttonClass} {turnsCollapsed
      ? 'bg-base-200 text-base-content'
      : 'text-ink-tertiary hover:text-base-content'}"
    aria-pressed={turnsCollapsed}
    title={turnsCollapsed
      ? t("trajectory.toolbar.expandTurns")
      : t("trajectory.toolbar.collapseTurns")}
    onclick={onToggleTurns}
  >
    <span class="font-mono text-[11px] leading-none" aria-hidden="true"
      >{turnsCollapsed ? "⊞" : "⊟"}</span
    >
    {t("trajectory.toolbar.turns")}
  </button>

  <button
    type="button"
    class="{buttonClass} {callsCollapsed
      ? 'bg-base-200 text-base-content'
      : 'text-ink-tertiary hover:text-base-content'}"
    aria-pressed={callsCollapsed}
    title={callsCollapsed
      ? t("trajectory.toolbar.expandCalls")
      : t("trajectory.toolbar.collapseCalls")}
    onclick={onToggleCalls}
  >
    <span class="font-mono text-[11px] leading-none" aria-hidden="true"
      >{callsCollapsed ? "⊞" : "⊟"}</span
    >
    {t("trajectory.toolbar.calls")}
  </button>

  <!-- Whole-log counters: machine data, so they use the mono stack. -->
  <div
    class="ml-2 hidden md:flex items-center gap-2 font-mono text-[11px] text-ink-tertiary"
  >
    {#if hasTiming}
      <span>{formatDuration(totals.durationMs)}</span>
    {/if}
    <span>{totals.turns} turns</span>
    <span>{totals.requests} req</span>
    <span>{totals.toolCalls} calls</span>
  </div>

  {#if isRunning}
    <span class="ml-2 flex items-center gap-1 text-[11px] text-ink-tertiary">
      <Spinner size={11} />
      {t("trajectory.toolbar.running")}
    </span>
  {/if}

  <div class="ml-auto relative">
    <Search
      size={11}
      class="absolute left-2 top-1/2 -translate-y-1/2 text-ink-tertiary pointer-events-none"
    />
    <input
      type="search"
      class="h-6 w-40 lg:w-56 pl-6 pr-2 rounded-md bg-base-200 border border-transparent text-[12px] text-base-content placeholder:text-ink-tertiary focus:border-primary/50 transition-colors"
      aria-label={t("trajectory.toolbar.search")}
      placeholder={t("trajectory.toolbar.searchPlaceholder")}
      value={search}
      oninput={(event) => onSearchChange(event.currentTarget.value)}
    />
  </div>
</div>
