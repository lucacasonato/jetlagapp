<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Grid from "../foundations/Grid.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import AnswerSummary from "./AnswerSummary.svelte";
  import HistoryDemo from "./HistoryDemo.svelte";
  import QuestionHistory from "./QuestionHistory.svelte";
  import { storyAnswer, storyQuestionClock, storyRef } from "./storydata.ts";

  const { Story } = defineMeta({
    title: "Questions/QuestionHistory",
    component: QuestionHistory,
    parameters: { status: "beta" },
  });
</script>

<!-- The seekers' history: filter by category, open a row. The asserted and Trickster-window answers carry their markers. -->
<Story name="Seekers">
  {#snippet template()}
    <HistoryDemo viewer="seeker" />
  {/snippet}
</Story>

<!-- The hider's history shows the same list. -->
<Story name="Hider">
  {#snippet template()}
    <HistoryDemo viewer="hider" />
  {/snippet}
</Story>

<!-- No questions yet. -->
<Story name="Empty">
  {#snippet template()}
    <ClockStage start={storyQuestionClock()} scrub={false}>
      <QuestionHistory questions={[]} />
    </ClockStage>
  {/snippet}
</Story>

<!-- One line per answer, for dense lists. -->
<Story name="AnswerSummary">
  {#snippet template()}
    <Grid columns={1} gap="200">
      <AnswerSummary question={storyRef("radar")} answer={{ kind: "no" }} provenance={{ kind: "computed" }} />
      <AnswerSummary question={storyRef("matching")} answer={{ kind: "yes" }} provenance={{ kind: "asserted" }} />
      <AnswerSummary question={storyRef("tentacle")} answer={storyAnswer("tentacle")} provenance={{ kind: "computed" }} tricksterWindow />
      <AnswerSummary question={storyRef("thermometer")} answer={{ kind: "hotter" }} />
    </Grid>
  {/snippet}
</Story>
