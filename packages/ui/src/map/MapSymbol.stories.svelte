<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import type { PointCategoryKey } from "@jetlag/map";
  import { POI_CATEGORY_KEYS, STALENESS_TIERS, STATION_STATES } from "@jetlag/map";
  import Grid from "../foundations/Grid.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import MapSymbol from "./MapSymbol.svelte";

  const { Story } = defineMeta({
    title: "Map/MapSymbol",
    component: MapSymbol,
    parameters: { status: "beta" },
  });

  const poi = (category: PointCategoryKey) => ({ kind: "poi", category }) as const;
</script>

<!-- Every marker the map draws, as the page draws it: stations by state, players by role and age, places by category. Words never wait on colour: each state differs by shape, ring, fill or dash. -->
<Story name="Markers">
  {#snippet template()}
    <Stack gap="600">
      <Stack gap="200">
        <Text msg={{ key: "maps.legend.section.stations" }} role="headline" as="h2" />
        <Inline gap="400" wrap>
          {#each STATION_STATES as state (state)}
            <MapSymbol symbol={{ kind: "station", state }} />
          {/each}
        </Inline>
      </Stack>
      <Stack gap="200">
        <Text msg={{ key: "maps.legend.section.players" }} role="headline" as="h2" />
        <Inline gap="400" wrap>
          {#each ["seeker", "hider"] as const as role (role)}
            {#each STALENESS_TIERS as tier (tier)}
              <MapSymbol symbol={{ kind: "player", role, tier, self: false }} />
            {/each}
            <MapSymbol symbol={{ kind: "player", role, tier: "fresh", self: true }} heading />
          {/each}
        </Inline>
      </Stack>
      <Stack gap="200">
        <Text msg={{ key: "maps.legend.section.pois" }} role="headline" as="h2" />
        <Grid columns={7} gap="200">
          {#each POI_CATEGORY_KEYS as category (category)}
            <MapSymbol symbol={poi(category)} />
          {/each}
        </Grid>
      </Stack>
      <Stack gap="200">
        <Text msg={{ key: "maps.legend.section.zones" }} role="headline" as="h2" />
        <Inline gap="400" wrap>
          <MapSymbol symbol={{ kind: "zone", variant: "own" }} />
          <MapSymbol symbol={{ kind: "zone", variant: "preview" }} />
          <MapSymbol symbol={{ kind: "zone", variant: "revealed" }} />
          <MapSymbol symbol={{ kind: "border" }} />
          <MapSymbol symbol={{ kind: "exclusion" }} />
        </Inline>
      </Stack>
      <Stack gap="200">
        <Text msg={{ key: "maps.legend.section.transit" }} role="headline" as="h2" />
        <Inline gap="400" wrap>
          {#each ["rail", "metro", "light_rail", "tram", "monorail", "funicular", "bus", "ferry"] as mode (mode)}
            <MapSymbol symbol={{ kind: "line", mode, color: "" }} />
          {/each}
          {#each [1, 2, 3, 4] as const as level (level)}
            <MapSymbol symbol={{ kind: "division", level }} />
          {/each}
        </Inline>
      </Stack>
    </Stack>
  {/snippet}
</Story>
