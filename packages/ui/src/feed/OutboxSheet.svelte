<!--
  Everything that is waiting to be delivered (04 §5.9.12, V2-5): a sheet
  around `OutboxList`. Needs a `ClockProvider`.
-->
<script lang="ts">
  import Sheet from "../overlays/Sheet.svelte";
  import OutboxList from "./OutboxList.svelte";
  import type { PendingIntent } from "./outbox.ts";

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
    now,
  }: Props = $props();
</script>

<Sheet bind:open title={{ key: "feed.outbox.title" }} size="medium" {onDismiss}>
  <OutboxList {items} {onRetryAll} {onRetry} {onDiscard} {onDetails} {now} />
</Sheet>
