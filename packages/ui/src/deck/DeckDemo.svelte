<!--
  A pretend room-creation controller around the deck builder, for the stories
  and their interaction tests. The counts, the preset and the filters change
  as they do in the app. Done shows how many cards the deck had.
-->
<script lang="ts">
  import { type CardSet, type MapDeckInput, MAP_LAYER_IDS } from "@jetlag/rules";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import DeckBuilder from "./DeckBuilder.svelte";
  import { type DemoState, initialDemo, modelOf, withCount, withFilter, withPreset, withShown } from "./deck-demo.ts";

  interface Props {
    /** `base`, or both sets (the expansion is on). */
    sets?: "base" | "both";
    /** `sparse`: a map without bridges, airports, museums and post offices, and little Street View. */
    map?: "unknown" | "full" | "sparse";
    /** Every card out: a deck that cannot be used. */
    empty?: boolean;
  }

  const { sets = "base", map = "unknown", empty = false }: Props = $props();

  const LEFT_OUT: readonly string[] = ["bridge", "commercial_airport", "museum", "post_office"];
  const input = $derived.by((): MapDeckInput | undefined => {
    if (map === "unknown") return undefined;
    return {
      layersWithFeatures: map === "full" ? MAP_LAYER_IDS : MAP_LAYER_IDS.filter((layer) => !LEFT_OUT.includes(layer)),
      limitedStreetView: map === "sparse",
    };
  });
  const cardSets = $derived<CardSet[]>(sets === "both" ? ["base", "expansion1"] : ["base"]);
  const fresh = $derived.by((): DemoState => {
    const start = initialDemo(cardSets, input);
    return empty ? { ...start, config: { entries: start.config.entries.map((e) => ({ ...e, count: 0 })) } } : start;
  });

  const scroll = typeof location !== "undefined" && new URLSearchParams(location.search).has("scroll");
  let changed = $state<DemoState>();
  let done = $state<number>();
  const current = $derived(changed ?? fresh);
  const model = $derived(modelOf(current));
</script>

<!-- With `?scroll` the page scrolls inside a box of its own, as in the app: that is what the sticky parts stick to. -->
<div class="scroll" data-testid="deck-scroll" data-scroll={scroll || undefined}>
  <Stack gap="400">
    <DeckBuilder
      {model}
      actions={{
        onCount: (id, count) => (changed = withCount(current, id, count)),
        onPreset: (id) => (changed = withPreset(current, id)),
        onFilter: (id) => (changed = withFilter(current, id)),
        onFilterRemove: () => (changed = withShown(current, false)),
        onFilterRestore: () => (changed = withShown(current, true)),
        onReset: () => (changed = withPreset(current, current.preset)),
        onDone: () => (done = model.total),
      }}
    />
    <div data-testid="deck-done">
      {#if done !== undefined}
        <Text msg={{ key: "rooms.deck.ratio.total", params: { count: done } }} role="caption" tone="secondary" numeric />
      {/if}
    </div>
  </Stack>
</div>

<style>
  .scroll[data-scroll] {
    box-sizing: border-box;
    block-size: calc(100vh - 6rem);
    overflow-y: auto;
    padding-inline: var(--wp-space-400);
  }
</style>
