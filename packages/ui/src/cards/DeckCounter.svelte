<!--
  Cards left in the draw pile (04 §5.6). Only counts: the order of the deck and
  what is in it are the server's. `reshuffled` notes that the discard pile was
  shuffled back in, so a count that jumped up makes sense.
-->
<script lang="ts">
  import ProgressBar from "../display/ProgressBar.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";

  interface Props {
    remaining: number;
    total?: number | undefined;
    /** The discard pile was shuffled back into the deck. */
    reshuffled?: boolean;
  }

  const { remaining, total, reshuffled = false }: Props = $props();

  const messages = getMessagesContext();
  const text = $derived(
    total === undefined
      ? { key: "game.deck.remaining", params: { count: remaining } }
      : { key: "game.deck.remainingOf", params: { count: remaining, total } },
  );
  const empty = $derived(remaining === 0);
</script>

<div class="deck" role="group" aria-label={messages.resolve(text)} data-empty={empty || undefined}>
  <span class="row" aria-hidden="true">
    <Icon name="card.deck" size="lg" />
    <Text msg={text} role="bodyStrong" numeric />
  </span>
  {#if total !== undefined && total > 0}
    <span class="bar" aria-hidden="true">
      <ProgressBar value={remaining} max={total} label={{ key: "game.deck.barLabel" }} thickness="thin" tone={remaining <= total / 5 ? "warning" : "accent"} />
    </span>
  {/if}
  {#if reshuffled}
    <Text msg={{ key: "game.deck.reshuffled" }} role="caption" tone="secondary" />
  {/if}
</div>

<style>
  .deck {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-inline-size: 8rem;
  }

  .row {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .deck[data-empty] .row {
    opacity: 0.7;
  }
</style>
