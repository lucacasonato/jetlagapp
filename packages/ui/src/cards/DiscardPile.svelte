<!--
  The discard pile (04 §5.6). Like the hand it has two shapes: the hider sees
  the cards, most recent first, and everyone else sees a count (`viewer="seeker"`
  takes no cards). Collapsed it shows the count and the top card; expanded,
  the whole pile.
-->
<script lang="ts">
  import Disclosure from "../containers/Disclosure.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { CardView } from "./cards.ts";
  import HiderCard from "./HiderCard.svelte";

  interface HiderProps {
    viewer: "hider";
    /** Oldest first, as the server keeps them. */
    cards: readonly CardView[];
    expanded?: boolean;
  }

  interface SeekerProps {
    viewer: "seeker";
    count: number;
  }

  type Props = HiderProps | SeekerProps;

  const props: Props = $props();

  const messages = getMessagesContext();
  const count = $derived(props.viewer === "hider" ? props.cards.length : props.count);
  const text = $derived({ key: "game.discard.count", params: { count } });
  const recent = $derived(props.viewer === "hider" ? [...props.cards].reverse() : []);
  const top = $derived(recent[0]);
  let open = $state(false);
  $effect(() => {
    if (props.viewer === "hider" && props.expanded !== undefined) open = props.expanded;
  });
</script>

{#if props.viewer === "seeker"}
  <span class="count" role="group" aria-label={messages.resolve(text)}>
    <span class="inner" aria-hidden="true">
      <Icon name="card.discard" size="md" />
      <Text msg={text} role="bodyStrong" numeric />
    </span>
  </span>
{:else if count === 0}
  <span class="count" role="group" aria-label={messages.resolve({ key: "game.discard.empty" })}>
    <span class="inner" aria-hidden="true">
      <Icon name="card.discard" size="md" />
      <Text msg={{ key: "game.discard.empty" }} role="body" tone="secondary" />
    </span>
  </span>
{:else}
  <div class="pile">
    <Disclosure bind:expanded={open} title={text} level={3}>
      <ul class="cards">
        {#each recent as card (card.id)}
          <li><HiderCard {card} state="discarded" density="listRow" /></li>
        {/each}
      </ul>
    </Disclosure>
    {#if !open && top !== undefined}
      <div class="top">
        <Text msg={{ key: "game.discard.top" }} role="caption" tone="secondary" />
        <HiderCard card={top} state="discarded" density="thumb" />
      </div>
    {/if}
  </div>
{/if}

<style>
  .count {
    display: inline-flex;
    padding: var(--wp-space-200) var(--wp-space-300);
  }

  .inner {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .pile {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .top {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  .cards {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
