<!--
  Story harness for ActiveStrip: reports the item that was pressed and moves
  the clock with the scrubber. It is not part of the library.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import ClockStage from "../time/ClockStage.svelte";
  import ActiveStrip from "./ActiveStrip.svelte";
  import { storyActiveItems, storyQuestionClock } from "./storydata.ts";

  let selected = $state("");
</script>

<ClockStage start={storyQuestionClock()}>
  <Stack gap="300">
    <ActiveStrip items={storyActiveItems("many")} onSelect={(id) => (selected = id)} />
    <p data-testid="selected"><Text msg={value(selected)} role="caption" /></p>
  </Stack>
</ClockStage>
