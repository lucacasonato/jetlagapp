<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import MapDemo from "./MapDemo.svelte";
  import QuestionDemo from "./QuestionDemo.svelte";
  import RadarAnswerDemo from "./RadarAnswerDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/QuestionGeometryOverlay",
    component: MapDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- Radar. While it waits for the answer only the star where the seekers asked and the dashed radius show; the result crosses out the side the hider is not on. -->
<Story name="Radar">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="radar" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Radar answered "yes": the hider is inside the circle. Everything outside it is crossed out, with the engine's mask in the same shape; the circle has nothing over it. -->
<Story name="RadarAnsweredYes">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <RadarAnswerDemo {map} answer="yes" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Radar answered "no": the hider is outside the circle. The circle is crossed out; the hatching never covers the side the hider is on. -->
<Story name="RadarAnsweredNo">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <RadarAnswerDemo {map} answer="no" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Thermometer. The dashed line is halfway between the start (filled star) and the end (outlined star). Answered, the side the hider is not on is crossed out. -->
<Story name="Thermometer">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="thermometer" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Matching a place: the area closer to the seekers' nearest museum than to any other, a Voronoi cell. Dots are the museums the question used. -->
<Story name="MatchingPlace">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="voronoi" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Measuring: the area within the seekers' own distance of a park. Closer is inside the dashed buffer. -->
<Story name="Measuring">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="measuring" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Tentacles: the circle around the seekers is split by the nearest of four museums. Everything but the region of the answer is crossed out. -->
<Story name="Tentacles">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="tentacle" mode="result" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- Matching an administrative division: the seekers' own neighbourhood against the rest of the game area. -->
<Story name="MatchingDivision">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionDemo {map} variant="divisionMatch" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
