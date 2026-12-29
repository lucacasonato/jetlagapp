<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import type { StoryMap as FixtureMap } from "../storydata-map.ts";
  import MapDemo from "./MapDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/MapScaleBar",
    component: MapDemo,
    parameters: { status: "beta" },
  });

  /** The middle of the game area, close enough to see a street. */
  function street(map: FixtureMap) {
    const [west, south, east, north] = map.scene.bbox;
    return { center: [(west + east) / 2, (south + north) / 2] as [number, number], zoom: 16.5 };
  }
</script>

<!-- A scale bar at the bottom start of every map, above the credits. It stands for a round length (50 m, 200 m, 1 km) and follows the zoom and the latitude as the map moves: zoom with the buttons, or pinch and scroll. Switch the game units in the toolbar: imperial shows feet and miles. -->
<Story name="Default">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Zoomed in to a street: the bar is tens of metres (tens of feet in imperial units). -->
<Story name="ZoomedIn">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} camera={street(map)} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- With the legend open: it opens above the scale bar and leaves it showing. -->
<Story name="WithLegend">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapDemo {map} legendOpen />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
