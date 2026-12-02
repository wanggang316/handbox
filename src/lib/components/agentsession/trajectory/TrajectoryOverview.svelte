<script lang="ts">
  /**
   * Timing overview above the ledger: every projected record on one of three
   * lanes — input, model, tools.
   *
   * Interaction mirrors a network waterfall, which is the gesture vocabulary
   * users already have for this shape: drag to focus an interval, click a bar
   * to select its record, right-click to clear the focus. Hovering reveals the
   * exact recorded times after a short delay, so sweeping across the lanes does
   * not flash a tooltip per bar.
   */
  import { X } from "@lucide/svelte";
  import { t } from "$lib/i18n";
  import { formatDuration } from "./model";
  import type {
    TrajectoryTimelineModel,
    TrajectoryTimelineSpan,
    TrajectoryTimeRange,
  } from "./timeline";

  interface Props {
    model: TrajectoryTimelineModel | null;
    /** Committed interval filter, or null when the whole log is shown. */
    focus: TrajectoryTimeRange | null;
    onFocusChange: (focus: TrajectoryTimeRange | null) => void;
    selectedIndex: number | null;
    onSelect: (index: number) => void;
  }

  let { model, focus, onFocusChange, selectedIndex, onSelect }: Props =
    $props();

  /** Delay before a hover is treated as an inspection rather than a sweep. */
  const TOOLTIP_DELAY_MS = 500;
  /** Below this the drag is a click, not an interval. */
  const DRAG_THRESHOLD_PX = 3;

  const LANES = [
    "trajectory.overview.lane.input",
    "trajectory.overview.lane.model",
    "trajectory.overview.lane.tools",
  ] as const;

  const span = $derived(model ? Math.max(model.end - model.start, 1) : 1);

  let trackWidth = $state(0);
  let track = $state<HTMLDivElement | null>(null);

  // In-progress drag, in domain units. Committed to `focus` on pointerup.
  let dragFrom = $state<number | null>(null);
  let dragTo = $state<number | null>(null);
  let dragStartX = 0;

  let hovered = $state<TrajectoryTimelineSpan | null>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  const active = $derived.by((): TrajectoryTimeRange | null => {
    if (dragFrom !== null && dragTo !== null) {
      return { start: Math.min(dragFrom, dragTo), end: Math.max(dragFrom, dragTo) };
    }
    return focus;
  });

  function colorOf(kind: TrajectoryTimelineSpan["kind"]): string {
    if (kind === "tool") return "var(--trj-tool)";
    if (kind === "assistant") return "var(--trj-model)";
    if (kind === "user") return "var(--trj-user)";
    if (kind === "context") return "var(--trj-context)";
    if (kind === "system") return "var(--trj-system)";
    return "var(--trj-marker)";
  }

  /** Percentage offset of a domain position inside the track. */
  function percent(value: number): number {
    if (!model) return 0;
    return ((value - model.start) / span) * 100;
  }

  function domainAt(clientX: number): number {
    if (!model || !track || trackWidth === 0) return 0;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    return model.start + ratio * span;
  }

  function handlePointerDown(event: PointerEvent) {
    if (!model || event.button !== 0) {
      return;
    }
    dragStartX = event.clientX;
    dragFrom = domainAt(event.clientX);
    dragTo = dragFrom;
    track?.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: PointerEvent) {
    if (dragFrom === null) {
      return;
    }
    dragTo = domainAt(event.clientX);
  }

  function handlePointerUp(event: PointerEvent) {
    if (dragFrom === null) {
      return;
    }
    const moved = Math.abs(event.clientX - dragStartX) >= DRAG_THRESHOLD_PX;
    const from = dragFrom;
    const to = dragTo ?? dragFrom;
    dragFrom = null;
    dragTo = null;
    track?.releasePointerCapture(event.pointerId);
    // A press that never moved is a dismissal, not a zero-width interval.
    onFocusChange(
      moved
        ? { start: Math.min(from, to), end: Math.max(from, to) }
        : null,
    );
  }

  function handleSpanEnter(target: TrajectoryTimelineSpan) {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => (hovered = target), TOOLTIP_DELAY_MS);
  }

  function handleSpanLeave() {
    clearTimeout(hoverTimer);
    hovered = null;
  }

  $effect(() => () => clearTimeout(hoverTimer));

  /** Wall-clock start, independent of the compressed domain. */
  function startedLabel(value: number | null): string {
    if (value === null) {
      return "—";
    }
    return new Date(value).toLocaleTimeString(undefined, {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
</script>

{#if model}
  <div class="shrink-0 border-b border-hairline pl-3 pr-4 py-2 select-none">
    <div class="flex gap-2">
      <div
        class="w-11 shrink-0 flex flex-col gap-[3px] font-mono text-[9px] leading-[12px] text-ink-tertiary text-right"
      >
        {#each LANES as lane (lane)}
          <div>{t(lane)}</div>
        {/each}
      </div>

      <!-- The track owns the pointer gestures; bars only report hover and
           selection, so a drag that starts on a bar still selects an interval. -->
      <div
        bind:this={track}
        bind:clientWidth={trackWidth}
        class="relative flex-1 flex flex-col gap-[3px] cursor-crosshair touch-none"
        role="presentation"
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={handlePointerUp}
        oncontextmenu={(event) => {
          event.preventDefault();
          onFocusChange(null);
        }}
      >
        <!-- Lanes carry no track of their own: an empty lane should read as
             "nothing ran here", and a painted rail would compete with the
             blocks for the same 12 px. -->
        {#each [0, 1, 2] as lane (lane)}
          <div class="relative h-[12px]">
            <!-- The bars' 1px right inset keeps back-to-back operations
                 countable: with idle removed they are contiguous, and without a
                 seam a busy turn renders as one undifferentiated band. -->
            {#each model.spans.filter((item) => item.lane === lane) as bar (bar.recordId)}
              <button
                type="button"
                tabindex="-1"
                aria-label={bar.recordId}
                class="absolute top-[1px] h-[10px] rounded-[2px] transition-[opacity,box-shadow] {selectedIndex ===
                bar.index
                  ? 'ring-2 ring-primary ring-offset-1 ring-offset-[var(--base-100)] z-10'
                  : 'hover:opacity-100'}"
                style="left: {percent(bar.start)}%; width: max(3px, calc({percent(
                  bar.end,
                ) - percent(bar.start)}% - 1px)); background: {bar.isError
                  ? 'var(--color-error)'
                  : colorOf(bar.kind)}; opacity: {bar.durationMs === null
                  ? 0.4
                  : 0.9};"
                onpointerenter={() => handleSpanEnter(bar)}
                onpointerleave={handleSpanLeave}
                onclick={() => onSelect(bar.index)}
              ></button>
            {/each}
          </div>
        {/each}

        <!-- Turn boundaries read as structure, so they stay hairlines. -->
        {#each model.turns as boundary (boundary.turn)}
          <div
            class="absolute top-0 bottom-0 w-px bg-hairline-strong/70 pointer-events-none"
            style="left: {percent(boundary.time)}%;"
          ></div>
        {/each}

        {#if active}
          <div
            class="absolute top-0 bottom-0 bg-primary/15 border-x border-primary/50 pointer-events-none"
            style="left: {percent(active.start)}%; width: {percent(active.end) -
              percent(active.start)}%;"
          ></div>
        {/if}

        {#if hovered}
          <!-- Anchored to the hovered bar; clamped so it never leaves the track. -->
          <div
            class="absolute z-[var(--z-popover)] top-full mt-1 max-w-[min(360px,80vw)] rounded-md border border-hairline bg-[var(--bg-card,var(--base-100))] px-2 py-1.5 shadow-lg pointer-events-none"
            style="left: clamp(0px, calc({percent(hovered.start)}% - 40px), calc(100% - 240px));"
          >
            <div class="text-[11px] text-base-content truncate">
              {hovered.kind} · #{hovered.index}
            </div>
            <div class="font-mono text-[10px] text-ink-tertiary">
              {startedLabel(hovered.startedAt)} · {formatDuration(
                hovered.durationMs,
              )}
            </div>
          </div>
        {/if}
      </div>
    </div>

    <!-- The compression rule lives on the Duration control's tooltip rather
         than in a standing line here: it never changes, and a permanent
         caption costs a row of the ledger on every session. -->
    {#if focus}
      <div class="mt-1.5 pl-[52px] flex">
        <button
          type="button"
          class="h-5 px-1.5 inline-flex items-center gap-1 rounded-md bg-primary/12 text-[10px] text-primary hover:bg-primary/20 transition-colors"
          onclick={() => onFocusChange(null)}
        >
          <X size={10} />
          {t("trajectory.overview.clearFocus")}
        </button>
      </div>
    {/if}
  </div>
{/if}
