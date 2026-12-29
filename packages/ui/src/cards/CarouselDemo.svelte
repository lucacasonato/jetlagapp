<!--
  Story harness for CardCarousel: five cards, opening on `start`, with the
  index of the card in the middle shown for the tests.
-->
<script lang="ts">
  import { userText } from "../msg.ts";
  import { storyHand } from "../storydata-cards.ts";
  import CardCarousel from "./CardCarousel.svelte";
  import HiderCard from "./HiderCard.svelte";

  interface Props {
    start?: number;
    /** Holds the row to 36rem, as a window that is narrow but not a phone. */
    roomy?: boolean;
    /** A height the cards must fit, as `--carousel-max-height`. */
    maxHeight?: string | undefined;
    /** One card has so much to read that it cannot fit at the smallest size. */
    overflowing?: boolean;
  }

  const { start = 0, roomy = false, maxHeight, overflowing = false }: Props = $props();

  const LONG = Array.from(
    { length: 12 },
    () => "The seekers read every line of this card before they decide.",
  ).join(" ");
  const hand = storyHand("M", 5);
  // The text of the third card runs on, so the limit cannot hold it.
  const cards = hand.map((card, index) =>
    overflowing && index === 2
      ? { ...card, text: userText(LONG) }
      : card
  );
  // svelte-ignore state_referenced_locally
  let active = $state(start);
</script>

<div class="frame" data-roomy={roomy ? "" : undefined} style:--carousel-max-height={maxHeight}>
  <CardCarousel count={cards.length} label={{ key: "game.hand.cardsLabel" }} mode="carousel" bind:active>
    {#snippet slide(index)}
      <HiderCard card={cards[index]!} state="inHand" density="full" />
    {/snippet}
  </CardCarousel>
  <output class="readout" data-testid="active">{active}</output>
</div>

<style>
  .frame {
    max-inline-size: 100%;
    margin-inline: auto;
  }

  .frame[data-roomy] {
    inline-size: 36rem;
  }

  .readout {
    display: none;
  }
</style>
