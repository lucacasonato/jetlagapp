<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import ActiveStrip from "./ActiveStrip.svelte";
  import StripDemo from "./StripDemo.svelte";
  import { storyActiveItems, storyNoQuestionItems, storyQuestionClock } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/ActiveStrip",
    component: ActiveStrip,
    parameters: { status: "beta" },
  });
</script>

<!-- A pending question, curses (the blocking one first), a Move timer and time traps: two show, the rest are behind "+3". Move the clock to see an item turn urgent. -->
<Story name="Many">
  {#snippet template()}
    <StripDemo />
  {/snippet}
</Story>

<!-- Empty draws nothing. One item. A seeker with nothing pending. An answer not delivered. -->
<Story name="Variants">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <Stack gap="300">
        <ActiveStrip items={storyActiveItems("none")} now={storyQuestionClock()} />
        <ActiveStrip items={storyActiveItems("one")} now={storyQuestionClock()} onSelect={() => {}} />
        <ActiveStrip items={storyNoQuestionItems()} now={storyQuestionClock()} />
        <ActiveStrip
          items={[{ id: "late", kind: "question", category: "radar", label: { key: "question.category.radar.name" }, notDelivered: true, timer: { kind: "answer", deadline: storyQuestionClock().add({ seconds: 40 }), startedAt: storyQuestionClock().subtract({ minutes: 4 }) } }]}
          now={storyQuestionClock()}
          onSelect={() => {}}
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
