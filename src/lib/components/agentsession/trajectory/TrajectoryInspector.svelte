<script lang="ts">
  /**
   * Local inspector for the selected record.
   *
   * Deliberately separate from the chat transcript's own detail affordances:
   * clicking a ledger row must not change what another view is showing. Three
   * tabs, in the order the questions usually come — what is this (Summary),
   * what did it say (Preview), what was actually recorded (Raw).
   *
   * Summary is facts first, then disclosures. The facts differ per kind and are
   * always worth the space; payloads (timing, reasoning, arguments, results)
   * fold so a request's identity stays visible above the fold.
   */
  import { Check, ChevronRight, Copy, X } from "@lucide/svelte";
  import { t, type MessageKey } from "$lib/i18n";
  import { renderMarkdown, copyToClipboard } from "$lib/utils";
  import { formatDuration, formatTokens, type TrajectoryRecord } from "./model";

  interface Props {
    record: TrajectoryRecord;
    onClose: () => void;
    /** Jump to another record — the request a tool call belongs to. */
    onNavigate: (recordId: string) => void;
    /** False when the log records no completion times, so timing is omitted. */
    hasTiming: boolean;
  }

  let { record, onClose, onNavigate, hasTiming }: Props = $props();

  type Tab = "summary" | "preview" | "raw";
  let tab = $state<Tab>("summary");

  type Section = "timing" | "thinking" | "arguments" | "result";
  // Payload sections open by default; reasoning does not, since it is usually
  // the longest thing here and rarely the reason the row was clicked.
  let open = $state<Record<Section, boolean>>({
    timing: true,
    thinking: false,
    arguments: true,
    result: false,
  });

  // A new selection always reopens on Summary: the previous record's tab rarely
  // answers the question that made the user click this one.
  $effect(() => {
    record.id;
    tab = "summary";
  });

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  async function copyRaw() {
    await copyToClipboard(rawJson);
    copied = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = false), 1500);
  }

  $effect(() => () => clearTimeout(copyTimer));

  const rawJson = $derived.by(() => {
    try {
      return JSON.stringify(record.raw, null, 2);
    } catch {
      return String(record.raw);
    }
  });

  /** Markdown-rendered body for the Preview tab, per kind. */
  const previewMarkdown = $derived.by(() => {
    const detail = record.detail;
    if (detail.kind === "assistant") return detail.text;
    if (detail.kind === "user" || detail.kind === "context") return detail.text;
    if (detail.kind === "compaction") return detail.summary;
    if (detail.kind === "tool") {
      return (detail.result ?? [])
        .map((block) => (block.type === "text" ? block.text : "![](image)"))
        .join("\n\n");
    }
    if (detail.kind === "system") return detail.prompt;
    return "";
  });

  const resultText = $derived.by(() => {
    if (record.detail.kind !== "tool") {
      return "";
    }
    return (record.detail.result ?? [])
      .map((block) => (block.type === "text" ? block.text : "[image]"))
      .join("\n");
  });

  const startedLabel = $derived(
    record.startedAt === null
      ? "—"
      : new Date(record.startedAt).toLocaleString(undefined, { hour12: false }),
  );

  /**
   * Output tokens over the whole recorded duration. The log has no time to
   * first token, so this is an average over the request, not decode speed —
   * the label says so rather than passing it off as generation throughput.
   */
  const throughput = $derived.by(() => {
    if (record.detail.kind !== "assistant" || !record.durationMs) {
      return null;
    }
    const output = record.detail.usage?.output ?? 0;
    if (output <= 0) {
      return null;
    }
    return output / (record.durationMs / 1000);
  });

  const statusLabel = $derived.by(() => {
    const detail = record.detail;
    if (detail.kind === "tool") {
      if (detail.status === "pending")
        return t("trajectory.inspector.status.pending");
      return detail.status === "error"
        ? t("trajectory.inspector.status.error")
        : t("trajectory.inspector.status.completed");
    }
    if (detail.kind === "assistant") {
      return detail.errorMessage ?? detail.stopReason;
    }
    return null;
  });

  function argsJson(args: unknown): string {
    try {
      return JSON.stringify(args, null, 2);
    } catch {
      return String(args);
    }
  }

  /** Kind hue, shared with the ledger badge so the two read as one object. */
  const hue = $derived.by(() => {
    if (record.isError) return "var(--color-error)";
    if (record.kind === "tool") return "var(--trj-tool)";
    if (record.kind === "assistant") return "var(--trj-model)";
    if (record.kind === "user") return "var(--trj-user)";
    if (record.kind === "context") return "var(--trj-context)";
    if (record.kind === "system") return "var(--trj-system)";
    return "var(--trj-marker)";
  });

  const TAB_KEYS: { id: Tab; label: MessageKey }[] = [
    { id: "summary", label: "trajectory.inspector.tab.summary" },
    { id: "preview", label: "trajectory.inspector.tab.preview" },
    { id: "raw", label: "trajectory.inspector.tab.raw" },
  ];
</script>

{#snippet fact(label: string, value: string, mono = true, indent = false)}
  <dt class="text-ink-tertiary {indent ? 'pl-3' : ''}">{label}</dt>
  <dd
    class="min-w-0 truncate {mono ? 'font-mono' : ''} {indent
      ? 'text-ink-subtle'
      : 'text-base-content'}"
    title={value}
  >
    {value}
  </dd>
{/snippet}

{#snippet sectionHeader(label: string, key: Section)}
  <button
    type="button"
    class="mt-3 pt-2 w-full h-7 flex items-center gap-1 border-t border-hairline text-left text-[11px] font-semibold uppercase tracking-[0.05em] text-base-content/45 hover:text-base-content/70 transition-colors"
    aria-expanded={open[key]}
    onclick={() => (open[key] = !open[key])}
  >
    <ChevronRight
      size={11}
      class="shrink-0 transition-transform duration-[var(--dur-fast)] {open[key]
        ? 'rotate-90'
        : ''}"
    />
    {label}
  </button>
{/snippet}

<aside
  class="w-[380px] xl:w-[440px] shrink-0 flex flex-col min-h-0 border-l border-hairline bg-base-100"
>
  <header class="shrink-0 flex items-center gap-2 px-3 h-9">
    <span
      class="inline-flex items-center h-[15px] px-[5px] rounded-[3px] font-mono text-[9px] leading-none tracking-[0.06em] uppercase"
      style="color: {hue}; background: color-mix(in oklch, {hue} 15%, transparent);"
    >
      {record.kind}
    </span>
    {#if record.turn >= 1 && record.step !== null}
      <span class="font-mono text-[11px] text-ink-tertiary">
        {t("trajectory.inspector.turnStep", {
          turn: record.turn,
          step: record.step,
        })}
      </span>
    {/if}
    <button
      type="button"
      class="ml-auto text-ink-tertiary hover:text-base-content transition-colors"
      aria-label={t("trajectory.inspector.close")}
      onclick={onClose}
    >
      <X size={14} />
    </button>
  </header>

  <div
    class="shrink-0 flex items-center gap-4 px-3 border-b border-hairline"
    role="tablist"
  >
    {#each TAB_KEYS as item (item.id)}
      <button
        type="button"
        class="h-7 text-[12px] border-b-2 -mb-px transition-colors {tab ===
        item.id
          ? 'border-primary text-primary font-medium'
          : 'border-transparent text-ink-tertiary hover:text-base-content'}"
        aria-selected={tab === item.id}
        role="tab"
        onclick={() => (tab = item.id)}
      >
        {t(item.label)}
      </button>
    {/each}
  </div>

  <div class="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 select-text">
    {#if tab === "summary"}
      <dl
        class="grid grid-cols-[104px_1fr] items-baseline gap-x-3 gap-y-[3px] text-[12px] leading-5"
      >
        {#if record.request !== null}
          <dt class="text-ink-tertiary">
            {t("trajectory.inspector.source")}
          </dt>
          <dd class="min-w-0">
            {#if record.parentId}
              <!-- A tool call's source is the request that issued it, and that
                   request is a row of its own — so this is a way back to it. -->
              <button
                type="button"
                class="inline-flex items-center gap-0.5 font-mono text-primary hover:underline"
                onclick={() => onNavigate(record.parentId!)}
              >
                {t("trajectory.inspector.request", { request: record.request })}
                <ChevronRight size={11} />
              </button>
            {:else}
              <span class="font-mono text-base-content">
                {t("trajectory.inspector.request", { request: record.request })}
              </span>
            {/if}
          </dd>
        {/if}

        {#if record.detail.kind === "context"}
          <!-- Attribution is the point of a context record: it says whose text
               the model read as if it were part of the prompt. -->
          {@render fact(
            t("trajectory.inspector.source"),
            record.detail.sources.join(", "),
          )}
        {/if}

        {#if statusLabel}
          <dt class="text-ink-tertiary">
            {t("trajectory.inspector.status")}
          </dt>
          <dd
            class="min-w-0 truncate font-mono {record.isError
              ? 'text-error'
              : 'text-base-content'}"
          >
            {statusLabel}
          </dd>
        {/if}

        {#if !record.inContext}
          {@render fact(
            t("trajectory.inspector.status"),
            t("trajectory.ledger.outOfContext"),
            false,
          )}
        {/if}

        {#if record.detail.kind === "assistant"}
          {@const usage = record.detail.usage}
          {@render fact(
            t("trajectory.inspector.tokens"),
            formatTokens(usage?.totalTokens),
          )}
          {@render fact(
            t("trajectory.inspector.tokens.input"),
            formatTokens(usage?.input),
            true,
            true,
          )}
          {@render fact(
            t("trajectory.inspector.tokens.output"),
            formatTokens(usage?.output),
            true,
            true,
          )}
          {#if usage?.cacheRead}
            {@render fact(
              t("trajectory.inspector.tokens.cacheRead"),
              formatTokens(usage.cacheRead),
              true,
              true,
            )}
          {/if}
          {#if usage?.cacheWrite}
            {@render fact(
              t("trajectory.inspector.tokens.cacheWrite"),
              formatTokens(usage.cacheWrite),
              true,
              true,
            )}
          {/if}
          {#if usage?.cost?.total}
            {@render fact(
              t("trajectory.inspector.cost"),
              `$${usage.cost.total.toFixed(6)}`,
            )}
          {/if}
          {@render fact(
            t("trajectory.inspector.provider"),
            record.detail.provider,
          )}
          {@render fact(t("trajectory.inspector.model"), record.detail.model)}
          {#if record.detail.responseModel}
            {@render fact(
              t("trajectory.inspector.responseModel"),
              record.detail.responseModel,
              true,
              true,
            )}
          {/if}
          {#if record.detail.responseId}
            {@render fact(
              t("trajectory.inspector.responseId"),
              record.detail.responseId,
              true,
              true,
            )}
          {/if}
        {/if}

        {#if record.detail.kind === "tool"}
          {@render fact(
            t("trajectory.inspector.tool"),
            record.detail.toolName,
          )}
          {@render fact(
            t("trajectory.inspector.callId"),
            record.detail.callId,
            true,
            true,
          )}
        {/if}

        {#if record.detail.kind === "compaction" && record.detail.tokensBefore !== null}
          {@render fact(
            t("trajectory.inspector.tokensBefore"),
            formatTokens(record.detail.tokensBefore),
          )}
        {/if}

        {#if record.detail.kind === "system"}
          {#if record.detail.provider}
            {@render fact(
              t("trajectory.inspector.provider"),
              record.detail.provider,
            )}
          {/if}
          {#if record.detail.model}
            {@render fact(t("trajectory.inspector.model"), record.detail.model)}
          {/if}
          {#if record.detail.tools.length > 0}
            {@render fact(
              t("trajectory.inspector.enabledTools"),
              record.detail.tools.join(", "),
            )}
          {/if}
        {/if}

        {#if record.detail.kind === "thinkingLevelChange"}
          {@render fact(
            t("trajectory.inspector.thinkingLevel"),
            record.detail.thinkingLevel,
          )}
        {/if}

        {#if record.detail.kind === "modelChange"}
          {@render fact(
            t("trajectory.inspector.provider"),
            record.detail.provider,
          )}
          {@render fact(
            t("trajectory.inspector.model"),
            record.detail.modelId,
          )}
        {/if}
      </dl>

      {#if hasTiming && record.startedAt !== null}
        {@render sectionHeader(t("trajectory.inspector.timing"), "timing")}
        {#if open.timing}
          <dl
            class="grid grid-cols-[104px_1fr] items-baseline gap-x-3 gap-y-[3px] text-[12px] leading-5"
          >
            {@render fact(t("trajectory.inspector.startedAt"), startedLabel)}
            {@render fact(
              t("trajectory.inspector.duration"),
              formatDuration(record.durationMs),
            )}
            {#if throughput !== null}
              <dt
                class="text-ink-tertiary"
                title={t("trajectory.inspector.throughputHint")}
              >
                {t("trajectory.inspector.throughput")}
              </dt>
              <dd class="font-mono text-ink-subtle">
                {throughput.toFixed(1)} tok/s
              </dd>
            {/if}
          </dl>
        {/if}
      {/if}

      {#if record.detail.kind === "tool"}
        {@render sectionHeader(
          t("trajectory.inspector.arguments"),
          "arguments",
        )}
        {#if open.arguments}
          <pre
            class="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-base-content">{argsJson(
              record.detail.args,
            )}</pre>
        {/if}

        {#if resultText}
          {@render sectionHeader(t("trajectory.inspector.result"), "result")}
          {#if open.result}
            <pre
              class="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 {record.isError
                ? 'text-error/90'
                : 'text-ink-subtle'}">{resultText}</pre>
          {/if}
        {/if}
      {/if}

      {#if record.detail.kind === "assistant" && record.detail.thinking}
        {@render sectionHeader(t("trajectory.inspector.thinking"), "thinking")}
        {#if open.thinking}
          <p
            class="whitespace-pre-wrap break-words text-[12px] leading-5 text-ink-subtle"
          >
            {record.detail.thinking}
          </p>
        {/if}
      {/if}
    {:else if tab === "preview"}
      {#if previewMarkdown}
        <div class="markdown-content text-[13px]">
          <!-- eslint-disable-next-line svelte/no-at-html-tags -->
          {@html renderMarkdown(previewMarkdown)}
        </div>
      {:else}
        <p class="text-[12px] text-ink-tertiary">
          {t("trajectory.inspector.empty")}
        </p>
      {/if}

      {#if record.detail.kind === "user" && record.detail.images.length > 0}
        <div
          class="mt-3 pt-2 border-t border-hairline text-[11px] text-ink-tertiary uppercase tracking-[0.06em]"
        >
          {t("trajectory.inspector.images")}
        </div>
        <div class="mt-2 flex flex-wrap gap-2">
          {#each record.detail.images as image, i (i)}
            <img
              class="max-h-40 rounded-md border border-hairline"
              src="data:{image.mimeType};base64,{image.data}"
              alt=""
            />
          {/each}
        </div>
      {/if}
    {:else}
      <div class="flex justify-end">
        <button
          type="button"
          class="inline-flex items-center gap-1 text-[11px] text-ink-tertiary hover:text-base-content transition-colors"
          onclick={copyRaw}
        >
          {#if copied}
            <Check size={12} />
            {t("trajectory.inspector.copied")}
          {:else}
            <Copy size={12} />
            {t("trajectory.inspector.copy")}
          {/if}
        </button>
      </div>
      <pre
        class="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-base-content">{rawJson}</pre>
    {/if}
  </div>
</aside>
