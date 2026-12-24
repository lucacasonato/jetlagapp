<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyCorrected, storyScore, storyTeam, storyZeroScore } from "../storydata-results.ts";
  import RunSummary from "./RunSummary.svelte";
  import SummaryDemo from "./SummaryDemo.svelte";

  const { Story } = defineMeta({
    title: "Results/RunSummary",
    component: RunSummary,
    parameters: { status: "beta" },
  });
</script>

<!-- The run end: the card slams, the rows cut in, the total counts up. A button plays it again, another shows the corrected score. -->
<Story name="Interactive">
  {#snippet template()}
    <SummaryDemo />
  {/snippet}
</Story>

<!-- A found run, as the hider's side sees it. -->
<Story name="Found">
  {#snippet template()}
    {@const run = storyScore()}
    <RunSummary
      ending="found"
      runIndex={2}
      runCount={3}
      team={storyTeam().name}
      score={run.score}
      hand={run.hand}
      awards={run.awards}
      pauses={run.pauses}
      questionsAsked={14}
      cursesCast={2}
      finalized
      viewer="hider"
      revealed
    />
  {/snippet}
</Story>

<!-- A seeker before the reveal: the public part, and the total as "so far". -->
<Story name="SeekerBeforeReveal">
  {#snippet template()}
    {@const run = storyScore()}
    <RunSummary
      ending="found"
      runIndex={2}
      runCount={3}
      team={storyTeam().name}
      score={run.score}
      hand={run.hand}
      awards={run.awards}
      pauses={run.pauses}
      questionsAsked={14}
      cursesCast={2}
      viewer="seeker"
    />
  {/snippet}
</Story>

<!-- A run that was rescored: the banner and the rows say what changed. -->
<Story name="Corrected">
  {#snippet template()}
    {@const runs = storyCorrected()}
    <RunSummary
      ending="found"
      runIndex={2}
      runCount={3}
      team={storyTeam().name}
      score={runs.after.score}
      previous={runs.before.score}
      hand={runs.after.hand}
      awards={runs.after.awards}
      pauses={runs.after.pauses}
      viewer="hider"
      revealed
    />
  {/snippet}
</Story>

<!-- The other ways a run ends. The visual baseline. -->
<Story name="Endings">
  {#snippet template()}
    {@const run = storyScore({ tinyHomeCasts: 0 })}
    {@const none = storyZeroScore()}
    <Stack gap="800">
      <RunSummary ending="sniped" runIndex={1} runCount={3} team={storyTeam(1).name} score={run.score} hand={run.hand} awards={run.awards} viewer="hider" revealed />
      <RunSummary ending="hardOut" runIndex={2} runCount={3} team={storyTeam(2).name} score={run.score} hand={run.hand} awards={run.awards} viewer="hider" revealed />
      <RunSummary ending="didNotHide" runIndex={3} runCount={3} team={storyTeam(0).name} score={none.score} viewer="hider" revealed />
    </Stack>
  {/snippet}
</Story>
