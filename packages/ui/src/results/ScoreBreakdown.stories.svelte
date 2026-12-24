<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyCorrected, storyScore, storyZeroScore } from "../storydata-results.ts";
  import ScoreBreakdown from "./ScoreBreakdown.svelte";

  const { Story } = defineMeta({
    title: "Results/ScoreBreakdown",
    component: ScoreBreakdown,
    parameters: { status: "beta" },
  });
</script>

<!-- The worked example of the rules (01 §7.1), as the hider sees it: every term in the order of the formula. -->
<Story name="Default">
  {#snippet template()}
    {@const run = storyScore()}
    <ScoreBreakdown score={run.score} hand={run.hand} awards={run.awards} pauses={run.pauses} viewer="hider" />
  {/snippet}
</Story>

<!-- A seeker before the reveal: the hand is one hidden row and the total says "so far". -->
<Story name="SeekerBeforeReveal">
  {#snippet template()}
    {@const run = storyScore()}
    <ScoreBreakdown score={run.score} hand={run.hand} awards={run.awards} pauses={run.pauses} viewer="seeker" />
  {/snippet}
</Story>

<!-- The same seeker after the reveal sees all of it. -->
<Story name="SeekerAfterReveal">
  {#snippet template()}
    {@const run = storyScore()}
    <ScoreBreakdown score={run.score} hand={run.hand} awards={run.awards} pauses={run.pauses} viewer="seeker" revealed />
  {/snippet}
</Story>

<!-- After a correction, each term that changed says what it was. -->
<Story name="Corrected">
  {#snippet template()}
    {@const runs = storyCorrected()}
    <ScoreBreakdown
      score={runs.after.score}
      previous={runs.before.score}
      hand={runs.after.hand}
      awards={runs.after.awards}
      pauses={runs.after.pauses}
      viewer="hider"
    />
  {/snippet}
</Story>

<!-- Every term, zero ones too, as a check against the rules' list. -->
<Story name="AllTerms">
  {#snippet template()}
    {@const run = storyZeroScore()}
    <ScoreBreakdown score={run.score} viewer="hider" showAll />
  {/snippet}
</Story>

<!-- The rows cut in and the total counts up. With reduced motion the final numbers show at once. -->
<Story name="Celebrate">
  {#snippet template()}
    {@const run = storyScore()}
    <ScoreBreakdown score={run.score} hand={run.hand} awards={run.awards} pauses={run.pauses} viewer="hider" celebrate />
  {/snippet}
</Story>

<!-- A run with no hand and no awards. -->
<Story name="Plain">
  {#snippet template()}
    {@const run = storyZeroScore()}
    <Stack gap="400">
      <ScoreBreakdown score={run.score} viewer="hider" />
    </Stack>
  {/snippet}
</Story>
