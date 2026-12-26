<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapDemo from "./MapDemo.svelte";
  import EliminationDemo from "./EliminationDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/EliminationMask",
    component: MapDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- What two questions ruled out on the Monaco map. The mask is one grey, hatched shape from the geo engine, with a thin edge round what is still possible. Stations ruled out turn hollow. Ask the next question to watch it grow. -->
<Story name="Default">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <EliminationDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Before the first question. The mask is already the part of the game area that no station's zone reaches, so the hider cannot be there. -->
<Story name="BeforeAnyQuestion">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <EliminationDemo {map} steps={0} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
