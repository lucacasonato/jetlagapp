<!--
  The delivery state of anything the viewer sends (04 §5.9.12, V2-5):
  messages, answers, questions, curse casts, evidence. It draws what the
  outbox says and decides nothing. `delivered` means the server acknowledged
  receipt, the moment that counts for deadlines (R9).

  The ladder, each step adding signal and never colour only:
  - sending for under two seconds, and delivered after two seconds: nothing
  - queued, no deadline: a clock glyph and "Not sent yet"
  - queued with a running deadline: a red block "Not delivered" with the
    countdown, a "Retry now" button and the sentence that the server counts it
    when it receives it
  - queued after the deadline: "Late. It counts when the server receives it."
  - failed: a danger block with the server's error and "What happened?"
  - delivered: a check for two seconds
  `inline` sits under a bubble, `badge` on a chip or a row, `block` inside a
  card. Needs a `ClockProvider`.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatRelativeTime } from "../format/formatters.ts";
  import Countdown from "../time/Countdown.svelte";
  import { deliveryView } from "./delivery.ts";
  import type { DeliveryInfo } from "./feed.ts";

  interface Props {
    state: DeliveryInfo["state"];
    queuedAt?: Temporal.Instant | undefined;
    deadline?: Temporal.Instant | undefined;
    deliveredAt?: Temporal.Instant | undefined;
    attempts?: number | undefined;
    nextRetryAt?: Temporal.Instant | undefined;
    /** `failed`: the server's error as a catalog reference. */
    problem?: DeliveryInfo["problem"];
    variant?: "inline" | "badge" | "block";
    /** `inline`: which side it lines up with, the side of its message. */
    align?: "start" | "end";
    onRetry?: (() => void) | undefined;
    onDetails?: (() => void) | undefined;
    /** A fixed server time instead of the clock, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  const {
    state,
    queuedAt,
    deadline,
    deliveredAt,
    attempts,
    nextRetryAt,
    problem,
    variant = "inline",
    align = "start",
    onRetry,
    onDetails,
    now: fixedNow,
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const now = $derived(fixedNow ?? clock.now());

  const view = $derived(
    deliveryView({ state, queuedAt, deadline, deliveredAt, attempts, nextRetryAt, problem }, now),
  );

  const ago = $derived(
    queuedAt === undefined
      ? undefined
      : formatRelativeTime(messages.formatContext, queuedAt, now, { style: "short" }),
  );
  const when = $derived(
    nextRetryAt !== undefined && Temporal.Instant.compare(nextRetryAt, now) > 0
      ? formatRelativeTime(messages.formatContext, nextRetryAt, now, { style: "short" })
      : undefined,
  );

  const text = $derived.by(() => {
    switch (view.kind) {
      case "sending":
        return { key: "feed.delivery.sending" };
      case "queued":
        return ago === undefined
          ? { key: "feed.delivery.queued" }
          : { key: "feed.delivery.queuedAgo", params: { ago } };
      case "urgent":
        return { key: "feed.delivery.urgentTitle" };
      case "late":
        return { key: "feed.delivery.late" };
      case "failed":
        return { key: "feed.delivery.failed" };
      case "delivered":
        return { key: "feed.delivery.delivered" };
      case "quiet":
        return undefined;
    }
  });
  const shortText = $derived(
    view.kind === "queued" || view.kind === "late" || view.kind === "urgent"
      ? { key: view.kind === "urgent" ? "feed.delivery.urgentTitle" : "feed.delivery.queued" }
      : text,
  );

  const icon = $derived(
    view.kind === "queued" || view.kind === "late"
      ? "time.clock"
      : view.kind === "urgent" || view.kind === "failed"
      ? "ui.warning"
      : view.kind === "delivered"
      ? "ui.check"
      : undefined,
  );
  const tone = $derived(
    view.kind === "urgent"
      ? "urgent"
      : view.kind === "late"
      ? "late"
      : view.kind === "failed"
      ? "danger"
      : view.kind === "queued"
      ? "pending"
      : view.kind === "delivered"
      ? "success"
      : "quiet",
  );
  const showRetry = $derived(
    onRetry !== undefined && (view.kind === "queued" || view.kind === "urgent" || view.kind === "late" || view.kind === "failed"),
  );
  const retrying = $derived(when === undefined ? undefined : { key: "feed.delivery.retrying", params: { when } });
</script>

{#if view.kind !== "quiet"}
  {#if variant === "block" && (view.kind === "urgent" || view.kind === "failed" || view.kind === "late")}
    <div class="block" data-tone={tone} role={view.kind === "urgent" ? "alert" : "status"}>
      <div class="head">
        <Icon name="ui.warning" size="md" />
        <Text msg={text!} role={view.kind === "late" ? "bodyStrong" : "banner"} tone="inherit" />
        {#if view.kind === "urgent"}
          <span class="clock">
            <Countdown
              kind="answer"
              label={{ key: "feed.delivery.deadlineLabel" }}
              deadline={view.deadline}
              size="s"
              compact
              now={fixedNow}
            />
          </span>
        {/if}
      </div>
      <div class="body">
        {#if view.kind === "urgent"}
          <Text msg={{ key: "feed.delivery.urgentBody" }} role="callout" tone="inherit" />
        {:else if view.kind === "failed"}
          <Text msg={problem ?? { key: "feed.delivery.failedDefault" }} role="callout" tone="inherit" />
        {/if}
        {#if retrying !== undefined}
          <Text msg={retrying} role="footnote" tone="inherit" />
        {/if}
        {#if showRetry || (view.kind === "failed" && onDetails !== undefined)}
          <div class="actions">
            {#if showRetry}
              <Button
                label={{ key: "feed.delivery.retryNow" }}
                variant={view.kind === "failed" ? "secondary" : "primary"}
                size={view.kind === "urgent" ? "hero" : "md"}
                icon="feed.retry"
                onPress={onRetry!}
              />
            {/if}
            {#if view.kind === "failed" && onDetails !== undefined}
              <Button label={{ key: "feed.delivery.whatHappened" }} variant="ghost" onPress={onDetails} />
            {/if}
          </div>
        {/if}
      </div>
    </div>
  {:else if variant === "badge"}
    <span class="badge" data-tone={tone} role="status">
      {#if view.kind === "sending"}
        <Spinner size="sm" />
      {:else if icon !== undefined}
        <Icon name={icon} size="sm" />
      {/if}
      {#if shortText !== undefined}<Text msg={shortText} role="label" tone="inherit" />{/if}
    </span>
  {:else}
    <div class="inline" data-align={align} data-tone={tone} data-urgent={view.kind === "sending" && view.urgent ? "" : undefined} role="status">
      <span class="line">
        {#if view.kind === "sending"}
          <Spinner size="sm" />
        {:else if icon !== undefined}
          <Icon name={icon} size="sm" />
        {/if}
        {#if text !== undefined}<Text msg={text} role="footnote" tone="inherit" />{/if}
        {#if view.kind === "urgent"}
          <Countdown
            kind="answer"
            label={{ key: "feed.delivery.deadlineLabel" }}
            deadline={view.deadline}
            size="chip"
            compact
            now={fixedNow}
          />
        {/if}
        {#if retrying !== undefined}
          <Text msg={retrying} role="footnote" tone="inherit" />
        {/if}
      </span>
      {#if view.kind === "failed"}
        <Text msg={problem ?? { key: "feed.delivery.failedDefault" }} role="footnote" tone="inherit" />
      {/if}
      {#if showRetry || (view.kind === "failed" && onDetails !== undefined)}
        <span class="links">
          {#if showRetry}
            <Button label={{ key: "feed.delivery.retryNow" }} variant="ghost" icon="feed.retry" onPress={onRetry!} />
          {/if}
          {#if view.kind === "failed" && onDetails !== undefined}
            <Button label={{ key: "feed.delivery.whatHappened" }} variant="ghost" onPress={onDetails} />
          {/if}
        </span>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .inline {
    display: grid;
    gap: var(--wp-space-050);
    justify-items: start;
    max-inline-size: 22rem;
    color: var(--wp-sys-text-secondary);
  }

  .inline[data-align="end"] {
    justify-items: end;
    text-align: end;
  }

  .inline[data-align="end"] .line,
  .inline[data-align="end"] .links {
    justify-content: flex-end;
  }

  .line {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    align-items: center;
  }

  /* The text buttons sit on the text's edge: their padding hangs outside. */
  .links {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--wp-space-100);
    margin-inline: calc(var(--wp-space-300) * -1);
  }

  [data-tone="pending"] {
    color: var(--wp-sys-status-pending-fg);
  }

  .inline[data-tone="urgent"],
  .inline[data-tone="late"],
  .inline[data-tone="danger"] {
    color: var(--wp-sys-status-danger-fg);
  }

  .inline[data-tone="success"] {
    color: var(--wp-sys-status-success-fg);
  }

  .badge {
    display: inline-flex;
    gap: var(--wp-space-100);
    align-items: center;
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-status-pending-container);
    color: var(--wp-sys-status-pending-fg);
  }

  .badge[data-tone="urgent"] {
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
  }

  .badge[data-tone="late"],
  .badge[data-tone="danger"] {
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  .badge[data-tone="success"] {
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  .block {
    display: grid;
    box-sizing: border-box;
    overflow: hidden;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) currentColor;
  }

  .head {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    align-items: center;
    padding: var(--wp-space-300);
  }

  .block[data-tone="urgent"] .head {
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
  }

  /* The countdown keeps its own colours, so it sits on a plain chip. */
  .clock {
    display: inline-flex;
    padding: var(--wp-space-050) var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
  }

  .body {
    display: grid;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
  }

  .body:empty {
    display: none;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
