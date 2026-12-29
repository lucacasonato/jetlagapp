<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import DeckBuilder from "./DeckBuilder.svelte";
  import DeckDemo from "./DeckDemo.svelte";

  const { Story } = defineMeta({
    title: "Rooms/DeckBuilder",
    component: DeckBuilder,
    parameters: { status: "beta" },
  });
</script>

<!-- The base deck. The mix bar and every count follow what is changed; Done reports the size of the deck. -->
<Story name="Base deck">
  {#snippet template()}
    <DeckDemo />
  {/snippet}
</Story>

<!-- The expansion is on. The presets start the deck over; the balanced one lands near 50 / 25 / 25. -->
<Story name="With the expansion">
  {#snippet template()}
    <DeckDemo sets="both" />
  {/snippet}
</Story>

<!-- A map with no bridges, airports, museums or post offices, and little Street View. Those curses start out of the deck, with the reason shown, and can be put back. -->
<Story name="Map leaves cards out">
  {#snippet template()}
    <DeckDemo sets="both" map="sparse" />
  {/snippet}
</Story>

<!-- A map that has everything the cards ask for: nothing is left out. -->
<Story name="Map has everything">
  {#snippet template()}
    <DeckDemo sets="both" map="full" />
  {/snippet}
</Story>

<!-- Every card is out. The mix is empty and the deck says it cannot be used. -->
<Story name="Empty deck">
  {#snippet template()}
    <DeckDemo empty />
  {/snippet}
</Story>
