<script lang="ts">
  /**
   * Local inspector for the selected record.
   *
   * Deliberately separate from the chat transcript's own detail affordances:
   * clicking a ledger row must not change what another view is showing. Three
   * tabs, in the order the questions usually come — what is this (Summary),
   * what did it say (Preview), what was actually recorded (Raw).
   */
  import { Check, Copy, X } from "@lucide/svelte";
  import { t, type MessageKey } from "$lib/i18n";
  import { renderMarkdown, copyToClipboard } from "$lib/utils";
  import { formatDuration, formatTokens, type TrajectoryRecord } from "./model";

  interface Props {
    record: TrajectoryRecord;
    onClose: () => void;
    /** False when the log records no completion times, so timing is omitted. */
    hasTiming: boolean;
  }

  let { record, onClose, hasTiming }: Props = $props();

  type Tab = "summary" | "preview" | "raw";
  let tab = $state<Tab>("summary");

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

  const TAB_KEYS: { id: Tab; label: MessageKey }[] = [
    { id: "summary", label: "trajectory.inspector.tab.summary" },
    { id: "preview", label: "trajectory.inspector.tab.preview" },
    { id: "raw", label: "trajectory.inspector.tab.raw" },
  ];
</script>

<aside
  class="w-[380px] xl:w-[440px] shrink-0 flex flex-col min-h-0 border-l border-hairline bg-base-100"
>
  <header class="shrink-0 flex items-center gap-2 px-3 h-9">
    <span
      class="font-mono text-[9px] tracking-[0.08em] uppercase text-ink-subtle"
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

  <div class="shrink-0 flex items-center gap-3 px-3 border-b border-hairline">
    {#each TAB_KEYS as item (item.id)}
      <button
        type="button"
        class="h-7 text-[12px] border-b-2 -mb-px transition-colors {tab ===
        item.id
          ? 'border-primary text-primary'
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
      <dl class="text-[12px] leading-6">
        {#if record.request !== null}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.source")}
            </dt>
            <dd class="font-mono text-base-content">
              {t("trajectory.inspector.request", { request: record.request })}
            </dd>
          </div>
        {/if}

        {#if record.detail.kind === "context"}
          <!-- Attribution is the point of a context record: it says whose text
               the model read as if it were part of the prompt. -->
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.source")}
            </dt>
            <dd class="font-mono text-base-content break-words">
              {record.detail.sources.join(", ")}
            </dd>
          </div>
        {/if}

        {#if statusLabel}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.status")}
            </dt>
            <dd
              class="font-mono {record.isError
                ? 'text-error'
                : 'text-base-content'}"
            >
              {statusLabel}
            </dd>
          </div>
        {/if}

        {#if !record.inContext}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.status")}
            </dt>
            <dd class="text-ink-tertiary">
              {t("trajectory.ledger.outOfContext")}
            </dd>
          </div>
        {/if}

        {#if record.detail.kind === "assistant"}
          {@const usage = record.detail.usage}
          <div class="mt-2 flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.tokens")}
            </dt>
            <dd class="font-mono text-base-content">
              {formatTokens(usage?.totalTokens)}
            </dd>
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 pl-3 text-ink-tertiary">
              {t("trajectory.inspector.tokens.input")}
            </dt>
            <dd class="font-mono text-ink-subtle">
              {formatTokens(usage?.input)}
            </dd>
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 pl-3 text-ink-tertiary">
              {t("trajectory.inspector.tokens.output")}
            </dt>
            <dd class="font-mono text-ink-subtle">
              {formatTokens(usage?.output)}
            </dd>
          </div>
          {#if usage?.cacheRead}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 pl-3 text-ink-tertiary">
                {t("trajectory.inspector.tokens.cacheRead")}
              </dt>
              <dd class="font-mono text-ink-subtle">
                {formatTokens(usage.cacheRead)}
              </dd>
            </div>
          {/if}
          {#if usage?.cacheWrite}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 pl-3 text-ink-tertiary">
                {t("trajectory.inspector.tokens.cacheWrite")}
              </dt>
              <dd class="font-mono text-ink-subtle">
                {formatTokens(usage.cacheWrite)}
              </dd>
            </div>
          {/if}
          {#if usage?.cost?.total}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.cost")}
              </dt>
              <dd class="font-mono text-ink-subtle">
                ${usage.cost.total.toFixed(6)}
              </dd>
            </div>
          {/if}

          <div class="mt-2 flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.provider")}
            </dt>
            <dd class="font-mono text-base-content truncate">
              {record.detail.provider}
            </dd>
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.model")}
            </dt>
            <dd class="font-mono text-base-content truncate">
              {record.detail.model}
            </dd>
          </div>
          {#if record.detail.responseModel}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.responseModel")}
              </dt>
              <dd class="font-mono text-ink-subtle truncate">
                {record.detail.responseModel}
              </dd>
            </div>
          {/if}
          {#if record.detail.responseId}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.responseId")}
              </dt>
              <dd class="font-mono text-ink-subtle truncate">
                {record.detail.responseId}
              </dd>
            </div>
          {/if}
        {/if}

        {#if record.detail.kind === "tool"}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.tool")}
            </dt>
            <dd class="font-mono text-base-content">
              {record.detail.toolName}
            </dd>
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.callId")}
            </dt>
            <dd class="font-mono text-ink-subtle truncate">
              {record.detail.callId}
            </dd>
          </div>
        {/if}

        {#if record.detail.kind === "compaction" && record.detail.tokensBefore !== null}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.tokensBefore")}
            </dt>
            <dd class="font-mono text-base-content">
              {formatTokens(record.detail.tokensBefore)}
            </dd>
          </div>
        {/if}

        {#if record.detail.kind === "system"}
          {#if record.detail.provider}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.provider")}
              </dt>
              <dd class="font-mono text-base-content truncate">
                {record.detail.provider}
              </dd>
            </div>
          {/if}
          {#if record.detail.model}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.model")}
              </dt>
              <dd class="font-mono text-base-content truncate">
                {record.detail.model}
              </dd>
            </div>
          {/if}
          {#if record.detail.tools.length > 0}
            <div class="flex gap-3">
              <dt class="w-28 shrink-0 text-ink-tertiary">
                {t("trajectory.inspector.enabledTools")}
              </dt>
              <dd class="font-mono text-ink-subtle break-words">
                {record.detail.tools.join(", ")}
              </dd>
            </div>
          {/if}
        {/if}

        {#if record.detail.kind === "thinkingLevelChange"}
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.thinkingLevel")}
            </dt>
            <dd class="font-mono text-base-content">
              {record.detail.thinkingLevel}
            </dd>
          </div>
        {/if}

        {#if hasTiming && record.startedAt !== null}
          <div
            class="mt-3 pt-2 border-t border-hairline text-[11px] text-ink-tertiary uppercase tracking-[0.06em]"
          >
            {t("trajectory.inspector.timing")}
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.startedAt")}
            </dt>
            <dd class="font-mono text-base-content">{startedLabel}</dd>
          </div>
          <div class="flex gap-3">
            <dt class="w-28 shrink-0 text-ink-tertiary">
              {t("trajectory.inspector.duration")}
            </dt>
            <dd class="font-mono text-base-content">
              {formatDuration(record.durationMs)}
            </dd>
          </div>
          {#if throughput !== null}
            <div class="flex gap-3">
              <dt
                class="w-28 shrink-0 text-ink-tertiary"
                title={t("trajectory.inspector.throughputHint")}
              >
                {t("trajectory.inspector.throughput")}
              </dt>
              <dd class="font-mono text-ink-subtle">
                {throughput.toFixed(1)} tok/s
              </dd>
            </div>
          {/if}
        {/if}
      </dl>

      {#if record.detail.kind === "tool"}
        <div
          class="mt-3 pt-2 border-t border-hairline text-[11px] text-ink-tertiary uppercase tracking-[0.06em]"
        >
          {t("trajectory.inspector.arguments")}
        </div>
        <pre
          class="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-base-content">{argsJson(
            record.detail.args,
          )}</pre>
      {/if}

      {#if record.detail.kind === "assistant" && record.detail.thinking}
        <div
          class="mt-3 pt-2 border-t border-hairline text-[11px] text-ink-tertiary uppercase tracking-[0.06em]"
        >
          {t("trajectory.inspector.thinking")}
        </div>
        <p
          class="mt-1 whitespace-pre-wrap break-words text-[12px] leading-5 text-ink-subtle"
        >
          {record.detail.thinking}
        </p>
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
