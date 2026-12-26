<!--
  The connection banner (04 §5.4, §5.9.12): reconnecting, offline, server
  maintenance, a slow connection, and a short "Back online" when it returns.
  It is hidden while online. `pendingCount` says how many changes wait in the
  outbox; `urgentPending` (an item with a running deadline) turns offline into
  the red "Your answer has not been delivered" and is announced assertively,
  once. Each state has an icon and words, never colour alone. The state is
  given; this component does not measure the connection.

  The banner is the top of the page when it shows: its background runs under
  the status bar and the notch, and its text sits below them, padded by the
  inset (`--wp-inset-top`, else `env(safe-area-inset-top)`) and, in landscape,
  by the side insets. `covering` tells the shell that the banner has taken the
  top inset, so the screen below must not pad for it a second time.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import { requireClockContext } from "../context/clock.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatRelativeTime } from "../format/formatters.ts";
  import type { IconName } from "@jetlag/tokens";
  import type { TextContent } from "../msg.ts";

  type State = "online" | "reconnecting" | "offline" | "maintenance" | "degraded";

  interface Props {
    state: State;
    retryAt?: Temporal.Instant | undefined;
    pendingCount?: number;
    urgentPending?: boolean;
    lastSyncedAt?: Temporal.Instant | undefined;
    onOpenOutbox?: (() => void) | undefined;
    /** How long "Back online" stays. Default two seconds. */
    confirmFor?: Temporal.Duration;
    now?: Temporal.Instant | undefined;
    /** True while the banner shows and so covers the top inset. */
    covering?: boolean;
  }

  let {
    state: phase,
    retryAt,
    pendingCount = 0,
    urgentPending = false,
    lastSyncedAt,
    onOpenOutbox,
    confirmFor = Temporal.Duration.from({ seconds: 2 }),
    now: fixedNow,
    covering = $bindable(false),
  }: Props = $props();

  const messages = getMessagesContext();
  const clock = requireClockContext();
  const announcer = getAnnouncer();

  let previous: State | undefined;
  let backOnline = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    const was = previous;
    previous = phase;
    if (phase === "online" && was !== undefined && was !== "online") {
      backOnline = true;
      clearTimeout(timer);
      timer = setTimeout(() => (backOnline = false), confirmFor.total({ unit: "milliseconds" }));
    } else if (phase !== "online") {
      backOnline = false;
      clearTimeout(timer);
    }
    return () => clearTimeout(timer);
  });

  const urgent = $derived(phase === "offline" && urgentPending);
  const tone = $derived(
    urgent ? "urgent" : backOnline && phase === "online" ? "back" : phase,
  );

  const content = $derived.by(
    (): { icon: IconName; head: string; body: TextContent | undefined } | undefined => {
      if (urgent) {
        return { icon: "ui.error", head: "sync.banner.offlineUrgent", body: { key: "sync.banner.offlineUrgentBody" } };
      }
      switch (phase) {
        case "online":
          return backOnline
            ? { icon: "ui.success", head: "sync.banner.backOnline", body: undefined }
            : undefined;
        case "reconnecting":
          return { icon: "sync.syncing", head: "sync.banner.reconnecting", body: { key: "sync.banner.reconnectingBody" } };
        case "offline":
          return {
            icon: "sync.cloudOff",
            head: "sync.banner.offline",
            body: pendingCount > 0
              ? { key: "sync.banner.offlinePending", params: { count: pendingCount } }
              : { key: "sync.banner.offlineBody" },
          };
        case "maintenance":
          return {
            icon: "ui.warning",
            head: "sync.banner.maintenance",
            body: retryAt === undefined
              ? { key: "sync.banner.maintenanceBodyNoRetry" }
              : { key: "sync.banner.maintenanceBody", params: { at: retryAt } },
          };
        case "degraded":
          return { icon: "ui.warning", head: "sync.banner.degraded", body: { key: "sync.banner.degradedBody" } };
      }
    },
  );

  $effect.pre(() => {
    covering = content !== undefined;
    return () => (covering = false);
  });

  const ago = $derived(
    lastSyncedAt === undefined
      ? undefined
      : formatRelativeTime(messages.formatContext, lastSyncedAt, fixedNow ?? clock.now(), { style: "short" }),
  );

  // Offline with something undelivered is announced once, assertively.
  $effect(() => {
    if (urgent) {
      announcer.announce({ key: "sync.banner.offlineUrgent" }, { politeness: "assertive", once: "sync.offlineUrgent" });
    } else {
      announcer.reset("sync.offlineUrgent");
    }
  });
</script>

{#if content !== undefined}
  <div class="banner" role={urgent ? "alert" : "status"} data-tone={tone}>
    <span class="icon"><Icon name={content.icon} size="md" /></span>
    <div class="text">
      <Text msg={{ key: content.head }} role="bodyStrong" tone="inherit" as="p" />
      {#if content.body !== undefined}
        <Text msg={content.body} role="callout" tone="inherit" as="p" />
      {/if}
      {#if ago !== undefined && phase !== "online"}
        <Text msg={{ key: "sync.banner.lastSynced", params: { ago } }} role="caption" tone="inherit" as="p" />
      {/if}
      {#if pendingCount > 0 && onOpenOutbox !== undefined && phase !== "online"}
        <span class="action">
          <Button label={{ key: "sync.banner.openOutbox" }} variant="tertiary" onPress={onOpenOutbox} />
        </span>
      {/if}
    </div>
  </div>
{/if}

<style>
  .banner {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    padding-block: var(--wp-space-300);
    padding-block-start: calc(
      var(--wp-space-300) + var(--wp-inset-top, env(safe-area-inset-top, 0px))
    );
    padding-inline-start: max(
      var(--wp-space-400),
      var(--wp-inset-start, env(safe-area-inset-left, 0px))
    );
    padding-inline-end: max(
      var(--wp-space-400),
      var(--wp-inset-end, env(safe-area-inset-right, 0px))
    );
    background: var(--wp-sys-status-offline-container);
    color: var(--wp-sys-status-offline-fg);
    border-block-end: var(--wp-border-frame-chip) solid currentColor;
  }

  /* The button is the banner's own text colour, so it reads on every tone,
     the red one included. */
  .banner :global(.wp-button) {
    --wp-button-fg: currentColor;
  }

  .banner[data-tone="reconnecting"] {
    background: var(--wp-sys-status-pending-container);
    color: var(--wp-sys-status-pending-fg);
  }

  .banner[data-tone="maintenance"],
  .banner[data-tone="degraded"] {
    background: var(--wp-sys-status-warning-container);
    color: var(--wp-sys-status-warning-fg);
  }

  .banner[data-tone="back"] {
    background: var(--wp-sys-status-success-container);
    color: var(--wp-sys-status-success-fg);
  }

  /* Undelivered with a deadline running: solid, heavy frame, impossible to miss. */
  .banner[data-tone="urgent"] {
    background: var(--wp-sys-status-pending-urgent-solid);
    color: var(--wp-sys-status-pending-urgent-on-solid);
    border-block-end: 0;
    box-shadow: inset 0 calc(var(--wp-border-frame-chip) * -3) 0 color-mix(in srgb, black 32%, transparent);
  }

  .icon {
    display: inline-flex;
    flex: none;
  }

  .text {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--wp-space-050);
    min-inline-size: 0;
  }

  /* The button label lines up with the text above it, not the button edge. */
  .action {
    align-self: flex-start;
    margin-block-start: var(--wp-space-100);
    margin-inline-start: calc(var(--wp-space-400) * -1);
  }
</style>
