<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { defaultVisible, layerGroups } from "@jetlag/map";
  import { storyMapNow, storyPlayers, storyZones } from "../storydata-map.ts";
  import MapSummary from "./MapSummary.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/MapSummary",
    component: MapSummary,
    parameters: { status: "beta" },
  });
</script>

<!-- What a screen reader gets in place of the canvas: how many stations, the layers that are on, each player and how old their location is, and the zones. -->
<Story name="Seeker">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@const groups = layerGroups(map.scene, { players: ["self", "team", "seekers"], zones: ["revealed"] })}
        <MapSummary
          {groups}
          values={defaultVisible(groups)}
          players={storyPlayers(map, "seeker")}
          zones={storyZones(map, "seeker")}
          now={storyMapNow()}
          remaining={{ remaining: 31, total: map.scene.counts.stations }}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's summary also names its hiding zone. -->
<Story name="Hider">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@const groups = layerGroups(map.scene, { players: ["self", "seekers"], zones: ["own", "revealed"] })}
        <MapSummary
          {groups}
          values={defaultVisible(groups)}
          players={storyPlayers(map, "hider")}
          zones={storyZones(map, "hider")}
          now={storyMapNow()}
        />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A map with every layer off and nobody on it. -->
<Story name="Empty">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@const groups = layerGroups(map.scene, { players: [], zones: [] })}
        <MapSummary {groups} values={new Set()} now={storyMapNow()} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
