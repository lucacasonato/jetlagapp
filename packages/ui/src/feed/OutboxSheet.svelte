<!--
  Everything that is waiting to be delivered (04 §5.9.12, V2-5): a sheet
  that lists the outbox, deadline-bound items pinned on top, the rest oldest
  first. Each row says what it is and where it stands with `DeliveryStatus`.
  "Retry all" asks the outbox to try now. "Discard" is offered only for kinds
  the user may drop, such as a chat message; the screen decides which. Needs
  a `ClockProvider`.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import Sheet from "../overlays/Sheet.svelte";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import { orderOutbox, outboxState, PENDING_ICONS, type PendingIntent } from "./outbox.ts";

  interface Props {
    open?: boolean;
    items: readonly PendingIntent[];
    onRetryAll?: (() => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
    onDiscard?: ((id: string) => void) | undefined;
    onDetails?: ((id: string) => void) | undefined;
    onDismiss?: (() => void) | undefined;
    /** A fixed server time instead of the clock, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  let {
    open = $bindable(false),
    items,
    onRetryAll,
    onRetry,
    onDiscard,
    onDetails,
    onDismiss,
    now: fixedNow,
  }: Props = $props();

  const clock = requireClockContext();
  const now = $derived(fixedNow ?? clock.now());
  const ordered = $derived(orderOutbox(items, now));
  const state = $derived(outboxState(items));
  const summary = $derived.by(() => {
    switch (state) {
      case "empty":
        return { key: "feed.outbox.empty" };
      case "pending":
        return { key: "feed.outbox.pending", params: { count: items.length } };
      case "sending":
        return { key: "feed.outbox.sending", params: { count: items.length } };
      case "failed":
        return {
          key: "feed.outbox.failed",
          params: { count: items.filter((item) => item.state === "failed").length },
        };
    }
  });
  const canRetryAll = $derived(
    onRetryAll !== undefined && items.some((item) => item.state === "queued"),
  );
</script>

<Sheet bind:open title={{ key: "feed.outbox.title" }} size="medium" {onDismiss}>
  <div class="outbox" data-state={state}>
    <div class="summary" role="status">
      <Text msg={summary} role="callout" tone="secondary" />
    </div>
    {#if ordered.length > 0}
      <ul class="list">
        {#each ordered as item (item.id)}
          <li class="row" data-state={item.state} data-kind={item.kind}>
            <span class="kind"><Icon name={PENDING_ICONS[item.kind]} size="md" /></span>
            <div class="what">
              <Text msg={item.summary} role="bodyStrong" />
              <DeliveryStatus
                state={item.state}
                queuedAt={item.queuedAt}
                deadline={item.deadline}
                attempts={item.attempts}
                nextRetryAt={item.nextRetryAt}
                problem={item.problem}
                variant="inline"
                onRetry={onRetry === undefined || item.state === "sending" ? undefined : () => onRetry(item.id)}
                onDetails={onDetails === undefined ? undefined : () => onDetails(item.id)}
                now={fixedNow}
              />
            </div>
            {#if item.discardable && onDiscard !== undefined}
              <Button
                label={{ key: "feed.outbox.discard" }}
                variant="ghost"
                confirm="twoStep"
                confirmLabel={{ key: "feed.outbox.discardConfirm" }}
                onPress={() => onDiscard(item.id)}
              />
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if canRetryAll}
      <Button label={{ key: "feed.outbox.retryAll" }} variant="primary" icon="feed.retry" fullWidth onPress={onRetryAll!} />
    {/if}
  </div>
</Sheet>

<style>
  .outbox {
    display: grid;
    gap: var(--wp-space-300);
  }

  .list {
    display: grid;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: var(--wp-space-300);
    align-items: start;
    padding: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-subtle);
  }

  .row[data-state="failed"] {
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-status-danger-fg);
  }

  .kind {
    display: inline-flex;
    padding-block-start: var(--wp-space-050);
    color: var(--wp-sys-text-secondary);
  }

  .what {
    display: grid;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }
</style>
