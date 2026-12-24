<!--
  Story harness for RunSummary: plays the run-end celebration, and plays it
  again on a button. A second button shows the corrected score of the same run.
-->
<script lang="ts">
  import { resultsMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import type { ViewerRole } from "../context/game.ts";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyCorrected, storyTeam } from "../storydata-results.ts";
  import RunSummary from "./RunSummary.svelte";

  interface Props {
    viewer?: ViewerRole;
  }

  const { viewer = "hider" }: Props = $props();

  const runs = storyCorrected();
  let round = $state(0);
  let corrected = $state(false);
  const shown = $derived(corrected ? runs.after : runs.before);
</script>

<Stack gap="400">
  <Inline gap="200" wrap>
    <Button label={resultsMessages.action.replay} variant="secondary" onPress={() => (round += 1)} />
    <Button
      label={corrected ? resultsMessages.action.original : resultsMessages.action.correct}
      variant="secondary"
      onPress={() => (corrected = !corrected)}
    />
  </Inline>
  {#key round}
    <RunSummary
      ending="found"
      runIndex={2}
      runCount={3}
      team={storyTeam().name}
      score={shown.score}
      previous={corrected ? runs.before.score : undefined}
      hand={shown.hand}
      awards={shown.awards}
      pauses={shown.pauses}
      questionsAsked={14}
      cursesCast={2}
      finalized={!corrected}
      {viewer}
      revealed
      celebrate
    />
  {/key}
</Stack>
