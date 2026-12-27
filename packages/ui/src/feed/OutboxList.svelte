<!--
  What is waiting to be delivered (04 §5.9.12, V2-5), as a list: deadline-bound
  items pinned on top, the rest oldest first, each with `DeliveryStatus`.
  The `list` variant is the outbox screen: each row is one item with what it
  holds, where it stands, a retry icon at the end and a menu for Discard, and
  "Retry all" is the screen's (in its bar). The `card` variant is the sheet's.
  "Retry all" asks the outbox to try now. "Discard" is offered only for kinds
  the user may drop, such as a chat message; the screen decides which. The
  sheet and the outbox screen both draw it. Needs a `ClockProvider`.
-->
<script lang="ts">
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import Menu from "../overlays/Menu.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import DeliveryStatus from "./DeliveryStatus.svelte";
  import { orderOutbox, outboxState, PENDING_ICONS, type PendingIntent } from "./outbox.ts";

  interface Props {
    items: readonly PendingIntent[];
    onRetryAll?: (() => void) | undefined;
    onRetry?: ((id: string) => void) | undefined;
    onDiscard?: ((id: string) => void) | undefined;
    onDetails?: ((id: string) => void) | undefined;
    variant?: "card" | "list";
    /** A fixed server time instead of the clock, for pictures and tests. */
    now?: Temporal.Instant | undefined;
  }

  const { items, onRetryAll, onRetry, onDiscard, onDetails, variant = "card", now: fixedNow }: Props = $props();

  let anchors = $state<Record<string, HTMLButtonElement | undefined>>({});
  let menuFor = $state<string | undefined>(undefined);

  const clock = requireClockContext();
  const now = $derived(fixedNow ?? clock.now());
  const ordered = $derived(orderOutbox(items, now));
  const listState = $derived(outboxState(items));
  const summary = $derived.by(() => {
    switch (listState) {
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

<div class="outbox" data-state={listState} data-variant={variant}>
  <div class="summary" role="status">
    <Text msg={summary} role="callout" tone="secondary" />
  </div>
  {#if variant === "list" && ordered.length > 0}
    <ul class="list" data-list>
      {#each ordered as item (item.id)}
        <li class="line" data-state={item.state} data-kind={item.kind}>
          <span class="kind"><Icon name={PENDING_ICONS[item.kind]} size="md" /></span>
          <div class="what">
            <Text msg={item.preview ?? item.summary} role="bodyStrong" maxLines={2} />
            <DeliveryStatus
              state={item.state}
              queuedAt={item.queuedAt}
              deadline={item.deadline}
              attempts={item.attempts}
              nextRetryAt={item.nextRetryAt}
              problem={item.problem}
              variant="inline"
              onDetails={onDetails === undefined ? undefined : () => onDetails(item.id)}
              now={fixedNow}
            />
          </div>
          {#if onRetry !== undefined && item.state !== "sending"}
            <IconButton icon="feed.retry" label={{ key: "feed.delivery.retryNow" }} onPress={() => onRetry(item.id)} />
          {/if}
          {#if item.discardable && onDiscard !== undefined}
            <IconButton
              bind:element={anchors[item.id]}
              icon="ui.more"
              label={{ key: "common.action.moreActions" }}
              onPress={() => (menuFor = item.id)}
            />
          {/if}
        </li>
      {/each}
    </ul>
    {#if menuFor !== undefined}
      <Menu
        open={true}
        anchor={anchors[menuFor]}
        label={{ key: "common.action.moreActions" }}
        items={[{ id: "discard", label: { key: "feed.outbox.discard" }, icon: "feed.trash", destructive: true }]}
        placement="bottom-end"
        onSelect={() => {
          const id = menuFor;
          menuFor = undefined;
          if (id !== undefined) onDiscard?.(id);
        }}
        onDismiss={() => (menuFor = undefined)}
      />
    {/if}
  {:else if ordered.length > 0}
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

  .line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    gap: var(--wp-space-200);
    align-items: center;
    padding: var(--wp-space-200) 0;
    border-block-end: var(--wp-border-frame-chip) solid var(--wp-sys-border-subtle);
  }

  .line .kind {
    padding: 0 var(--wp-space-100);
  }

  .line[data-state="failed"] .kind {
    color: var(--wp-sys-status-danger-fg);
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
