<!--
  The outbox (03 §9.3, G38): what this device has not delivered yet, with its
  state, its age and what can be done about it, and when the server was last
  heard from. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    OutboxList,
    type PendingIntent,
  } from "@jetlag/ui";

  interface Props {
    items: readonly PendingIntent[];
    now: Temporal.Instant;
    onRetry: (id: string) => void;
    onDiscard: (id: string) => void;
  }

  const { items, now, onRetry, onDiscard }: Props = $props();
</script>

<div class="outbox" data-testid="outbox">
  <div class="column">
    <OutboxList variant="list" {items} {onRetry} {onDiscard} {now} />
  </div>
</div>

<style>
  .outbox {
    display: flex;
    justify-content: center;
    padding: var(--wp-space-400);
  }

  .column {
    display: grid;
    gap: var(--wp-space-400);
    inline-size: 100%;
    max-inline-size: 40rem;
    align-content: start;
  }
</style>
