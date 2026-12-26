<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import LayerToggleDemo from "./LayerToggleDemo.svelte";
  import LayerToggle from "./LayerToggle.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/LayerToggle",
    component: LayerToggle,
    parameters: { status: "beta" },
  });
</script>

<!-- The list in place. Groups with several layers have a button to switch them all. Every layer has its symbol and how many the map has. -->
<Story name="List">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <LayerToggleDemo {map} inline />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A phone opens it as a sheet. The web opens a popover under the layers button, and a narrow window makes it a sheet too. -->
<Story name="Opened">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <LayerToggleDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's list has the hiding zone layers a seeker's never has. -->
<Story name="HiderView">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <LayerToggleDemo {map} view="hider" inline />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
