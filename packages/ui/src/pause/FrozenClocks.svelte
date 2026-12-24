<!--
  The clocks that stopped with a pause or a rest: each shows the time it holds,
  frozen, at full contrast. They move again when the game does.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import Countdown from "../time/Countdown.svelte";
  import type { FrozenClock } from "./pause.ts";

  interface Props {
    clocks: readonly FrozenClock[];
    reason: "game" | "rest";
    pausedAt: Temporal.Instant;
  }

  const { clocks, reason, pausedAt }: Props = $props();

  const messages = getMessagesContext();
</script>

{#if clocks.length > 0}
  <ul class="clocks" aria-label={messages.resolve({ key: "game.pause.frozen" })}>
    {#each clocks as clock (clock.id)}
      <li>
        <Countdown
          kind={clock.kind}
          label={clock.label}
          deadline={pausedAt.add(clock.remaining)}
          remainingAtPause={clock.remaining}
          {pausedAt}
          pausedReason={reason}
          size="s"
        />
      </li>
    {/each}
  </ul>
{:else}
  <Text msg={{ key: "game.pause.noClocks" }} role="callout" tone="secondary" />
{/if}

<style>
  .clocks {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
