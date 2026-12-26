<!--
  The small always-visible sync state for the top bar (04 §5.9.12): synced (a
  quiet check), syncing (a spinner), pending with a count, offline with how
  long ("Offline · 3 min") and error. The text is always written, and the
  accessible name carries the detail ("Offline, last synced 3 minutes ago").
  With `onPress` it is a button that opens the outbox sheet.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { requireClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Spinner from "../display/Spinner.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatRelativeTime } from "../format/formatters.ts";

  interface Props {
    state: "synced" | "syncing" | "pending" | "offline" | "error";
    pendingCount?: number;
    lastSyncedAt?: Temporal.Instant | undefined;
    onPress?: (() => void) | undefined;
    now?: Temporal.Instant | undefined;
  }

  const { state, pendingCount = 0, lastSyncedAt, onPress, now: fixedNow }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();

  const ago = $derived(
    lastSyncedAt === undefined
      ? undefined
      : formatRelativeTime(messages.formatContext, lastSyncedAt, fixedNow ?? clock.now(), { style: "short" }),
  );

  const agoLong = $derived(
    lastSyncedAt === undefined
      ? undefined
      : formatRelativeTime(messages.formatContext, lastSyncedAt, fixedNow ?? clock.now(), { style: "long" }),
  );

  const text = $derived.by(() => {
    switch (state) {
      case "synced":
        return { key: "sync.status.synced" };
      case "syncing":
        return { key: "sync.status.syncing" };
      case "pending":
        return { key: "sync.status.pending", params: { count: pendingCount } };
      case "offline":
        return ago === undefined
          ? { key: "sync.status.offline" }
          : { key: "sync.status.offlineSince", params: { ago } };
      case "error":
        return { key: "sync.status.error" };
    }
  });
  const name = $derived.by(() => {
    switch (state) {
      case "synced":
        return { key: "sync.status.label.synced" };
      case "syncing":
        return { key: "sync.status.label.syncing" };
      case "pending":
        return { key: "sync.status.label.pending", params: { count: pendingCount } };
      case "offline":
        return ago === undefined
          ? { key: "sync.status.label.offlineNever" }
          : { key: "sync.status.label.offline", params: { ago, agoLong } };
      case "error":
        return { key: "sync.status.label.error" };
    }
  });
  const icon = $derived<IconName | undefined>(
    state === "synced"
      ? "ui.check"
      : state === "offline"
      ? "sync.cloudOff"
      : state === "error"
      ? "ui.error"
      : state === "pending"
      ? "time.clock"
      : undefined,
  );
</script>

{#snippet face()}
  <span class="status" data-state={state}>
    {#if state === "syncing"}
      <Spinner size="sm" />
    {:else if icon !== undefined}
      <Icon name={icon} size="sm" />
    {/if}
    <Text msg={text} role="label" tone="inherit" numeric />
  </span>
{/snippet}

{#if onPress === undefined}
  <span class="static" role="status" aria-label={messages.resolve(name)}>
    <span aria-hidden="true">{@render face()}</span>
  </span>
{:else}
  <Pressable {onPress} label={name} radius="pill" hitSlop="outset">
    <span aria-hidden="true">{@render face()}</span>
  </Pressable>
{/if}

<style>
  .static {
    display: inline-flex;
  }

  /* Every state is the same pill, so quiet and loud states line up. Synced
     and syncing have a quiet fill. */
  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: 1.75rem;
    padding: var(--wp-space-050) var(--wp-space-300);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .status[data-state="pending"] {
    background: var(--wp-sys-status-pending-container);
    color: var(--wp-sys-status-pending-fg);
  }

  .status[data-state="offline"] {
    background: var(--wp-sys-status-offline-container);
    color: var(--wp-sys-status-offline-fg);
  }

  .status[data-state="error"] {
    background: var(--wp-sys-status-danger-container);
    color: var(--wp-sys-status-danger-fg);
  }

  .status[data-state="synced"] {
    color: var(--wp-sys-status-success-fg);
  }
</style>
