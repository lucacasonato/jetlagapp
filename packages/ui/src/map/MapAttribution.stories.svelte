<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import MapAttribution from "./MapAttribution.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/MapAttribution",
    component: MapAttribution,
    parameters: { status: "beta" },
  });
</script>

<!-- The OpenStreetMap credit stays on the map. The button opens every credit of the map version with its licence. -->
<Story name="Collapsed">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapAttribution entries={map.attribution} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<Story name="Expanded">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <MapAttribution entries={map.attribution} expanded />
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
          <MapAttribution entries={map.attribution} />
          <MapAttribution entries={map.attribution} expanded />
        </Stack>
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
