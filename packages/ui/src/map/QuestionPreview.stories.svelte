<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import AskPreviewDemo from "./AskPreviewDemo.svelte";
  import QuestionPageDemo from "./QuestionPageDemo.svelte";
  import StoryMap from "./StoryMap.svelte";

  const { Story } = defineMeta({
    title: "Map/QuestionPreview",
    component: AskPreviewDemo,
    parameters: { status: "beta" },
  });
</script>

<!-- Before asking: a custom radar in the ask sheet. The crop of the map shows what a yes and a no would keep around where the seekers stand, above the cost and the send button. Change the distance and the circle follows. -->
<Story name="AskPreview">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <AskPreviewDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The seekers' page of a radar: where and when they asked, and the side the answer keeps. "Show the preview" shows the question while it waits, with both outcomes. -->
<Story name="QuestionPageSeeker">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionPageDemo {map} />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>

<!-- The hider's page of the same radar: the star with the time is where the seekers asked from, the circle is anchored there. -->
<Story name="QuestionPageHider">
  {#snippet template()}
    <StoryMap>
      {#snippet children(map)}
        <QuestionPageDemo {map} viewer="hider" />
      {/snippet}
    </StoryMap>
  {/snippet}
</Story>
