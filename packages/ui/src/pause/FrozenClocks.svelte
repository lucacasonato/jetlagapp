<!--
  The clocks that stopped with a pause or a rest: one grouped list, a row per
  clock with its name and the time it holds, frozen, at full contrast. They
  move again when the game does. `reason` says why for assistive technology.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import { formatCountdown } from "../time/countdown.ts";
  import type { FrozenClock } from "./pause.ts";

  interface Props {
    clocks: readonly FrozenClock[];
    reason: "game" | "rest";
    pausedAt: Temporal.Instant;
  }

  const { clocks, reason }: Props = $props();

  const messages = getMessagesContext();
</script>

{#if clocks.length > 0}
  <ul class="clocks" aria-label={messages.resolve({ key: "game.pause.frozen" })} data-reason={reason}>
    {#each clocks as clock (clock.id)}
      <li class="row">
        <span class="mark"><Icon name="time.pause" size="sm" /></span>
        <Text msg={clock.label} role="body" />
        <span
          class="value"
          role="timer"
          data-state="paused"
          aria-label={messages.resolve({
            key: "game.countdown.labelPaused",
            params: { label: messages.resolve(clock.label), remaining: clock.remaining },
          })}
        >
          <Text msg={{ key: "game.countdown.digits", params: { digits: formatCountdown(messages.locale, clock.remaining, "ceil") } }} role="timerS" numeric />
        </span>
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
    margin: 0;
    padding: 0;
    overflow: hidden;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    list-style: none;
  }

  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-200) var(--wp-space-400);
  }

  .row + .row {
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }

  .mark {
    display: inline-flex;
    color: var(--wp-sys-status-paused-fg);
  }
</style>
