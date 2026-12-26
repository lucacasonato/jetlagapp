<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { defaultVisible, layerGroups, legendSections, type MapLayerId } from "@jetlag/map";
  import Stack from "../foundations/Stack.svelte";
  import { storyMapNow, storyPlayers, storyStationStates, storyZones } from "../storydata-map.ts";
  import MapLegend from "./MapLegend.svelte";
  import StoryMap from "./StoryMap.svelte";
  import { stalenessTier } from "@jetlag/map";

  const { Story } = defineMeta({
    title: "Map/MapLegend",
    component: MapLegend,
    parameters: { status: "beta" },
  });
</script>

{#snippet legend(
  map: import("../storydata-map.ts").StoryMap,
  view: "seeker" | "hider",
  extra: readonly MapLayerId[],
  expanded: boolean,
)}
  {@const players = storyPlayers(map, view)}
  {@const zones = storyZones(map, view)}
  {@const groups = layerGroups(
    map.scene,
    view === "seeker"
      ? { players: ["self", "team", "seekers"], zones: ["revealed"] }
      : { players: ["self", "seekers"], zones: ["own", "revealed"] },
  )}
  {@const sections = legendSections({
    scene: map.scene,
    visible: new Set([...defaultVisible(groups), ...extra]),
    stationStates: new Set(storyStationStates(map).values()),
    players: players.map((p) => ({ role: p.role, group: p.group, tier: stalenessTier(p.fixAt, storyMapNow()) })),
    zones: zones.map((z) => z.variant),
  })}
  <MapLegend {sections} {expanded} />
{/snippet}

<!-- Closed, it is one row with the legend's name. -->
<Story name="Collapsed">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@render legend(map, "seeker", [], false)}
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Open: only what is on the map, each entry a symbol and words. Player marks show every age and the shape that tells the hider from a seeker. -->
<Story name="Expanded">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@render legend(map, "seeker", ["pois:museum", "pois:park", "adminDivisions:1", "adminDivisions:2"], true)}
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's legend also explains the hiding zone. -->
<Story name="HiderView">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        {@render legend(map, "hider", [], true)}
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Both states side by side. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <Stack gap="400">
          {@render legend(map, "seeker", [], false)}
          {@render legend(map, "seeker", ["pois:museum"], true)}
        </Stack>
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
