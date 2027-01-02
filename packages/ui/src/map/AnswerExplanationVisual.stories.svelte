<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ExplanationDemo from "./ExplanationDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/AnswerExplanationVisual",
    component: ExplanationDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- A seeker's explanation of a radar answer: what the answer rules out is crossed out, the rest is clear, with the sentence under it as the text alternative. -->
<Story name="Seeker">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExplanationDemo {map} variant="radar" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's explanation: the same, plus their own dot and "Hider is here". -->
<Story name="Hider">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExplanationDemo {map} variant="thermometer" viewer="hider" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The preview a seeker sees before sending: one picture per answer, "If hotter" and "If colder", each crossing out what that answer would rule out. -->
<Story name="Preview">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExplanationDemo {map} variant="thermometer" mode="preview" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- All six diagrams as thumbnails, the size of a list row: radar, thermometer, matching a place, measuring, tentacles and matching a division. -->
<Story name="Variants">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <ExplanationDemo {map} size="mini" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
