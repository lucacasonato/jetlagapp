<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyHand } from "../storydata-cards.ts";
  import CardSelectGrid from "./CardSelectGrid.svelte";
  import DeckCounter from "./DeckCounter.svelte";
  import DiscardPile from "./DiscardPile.svelte";
  import SelectDemo from "./SelectDemo.svelte";

  const { Story } = defineMeta({
    title: "Cards/Deck and discard",
    component: DeckCounter,
    parameters: { status: "beta" },
  });

  const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
</script>

<!-- The draw pile as a count: plenty, low, empty, and after a reshuffle. -->
<Story name="Deck">
  {#snippet template()}
    <Stack gap="400" align="start">
      <DeckCounter remaining={62} total={100} />
      <DeckCounter remaining={9} total={100} />
      <DeckCounter remaining={0} total={100} />
      <DeckCounter remaining={41} reshuffled />
    </Stack>
  {/snippet}
</Story>

<!-- The discard pile: the hider sees the cards, a seeker a count. -->
<Story name="Discard">
  {#snippet template()}
    <Stack gap="400">
      <DiscardPile viewer="hider" cards={storyHand("M", 4)} />
      <DiscardPile viewer="hider" cards={[]} />
      <DiscardPile viewer="seeker" count={7} />
    </Stack>
  {/snippet}
</Story>

<!-- Pay a cost of two cards. The running count turns to "Enough" at two, and a third is not taken. -->
<Story name="Pay two cards">
  {#snippet template()}
    <SelectDemo constraint={{ type: "count", count: 2 }} />
  {/snippet}
</Story>

<!-- Pay with time bonuses worth at least twenty minutes. Cards that are not bonuses cannot be chosen. -->
<Story name="Pay minutes">
  {#snippet template()}
    <SelectDemo constraint={{ type: "minutes", atLeast: minutes(20) }} />
  {/snippet}
</Story>

<!-- Discard Me pays a discard cost whole, so it has a shortcut. -->
<Story name="Discard Me">
  {#snippet template()}
    <SelectDemo constraint={{ type: "count", count: 3 }} withDiscardMe />
  {/snippet}
</Story>

<!-- The whole hand. -->
<Story name="Whole hand">
  {#snippet template()}
    <CardSelectGrid cards={storyHand("M", 3)} constraint={{ type: "hand" }} selected={["hand-0", "hand-1", "hand-2"]} />
  {/snippet}
</Story>
