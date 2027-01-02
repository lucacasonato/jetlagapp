<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ExclusionDemo from "./ExclusionDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/Exclusion",
    component: ExclusionDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- A radar waits for its answer: only the star where the seekers asked and the dashed circle. Nothing is crossed out yet, and nothing tints the map. -->
<Story name="NoAnswers">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="noAnswers" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A radar answered "yes": everything outside the circle is crossed out. The circle, where the hider is, has no overlay at all. -->
<Story name="RadarYes">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="radarYes" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A radar answered "no": the circle is crossed out, the rest of the game area is clear. -->
<Story name="RadarNo">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="radarNo" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Three radars whose answers overlap: what they rule out is joined into one shape, so the hatch is as dark where two answers agree as where one does. -->
<Story name="Overlapping">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="overlapping" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- A thermometer answered "hotter": the start's side of the dividing line is crossed out, the same hatch as a radar. -->
<Story name="Thermometer">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="thermometer" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Outside the play area is crossed out with the same hatch as what the answers rule out, so the two read as one: the hider can be in neither. -->
<Story name="OutsidePlayArea">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExclusionDemo {map} story="outside" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
