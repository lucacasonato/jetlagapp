<!--
  Story harness for HidingOrderList: a button that moves the game to the next
  run, so the interaction tests can see the statuses and the spoken names
  change. Before the game starts the first run is next.
-->
<script lang="ts">
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyRuns } from "../storydata-game.ts";
  import HidingOrderList from "./HidingOrderList.svelte";

  interface Props {
    count?: number;
    compact?: boolean;
  }

  const { count = 3, compact = false }: Props = $props();

  let current = $state(-1);
  const runs = $derived(storyRuns(current, count));
</script>

<Stack gap="300" align="start">
  <HidingOrderList {runs} {compact} />
  <Button
    label={gameMessages.action.nextRun}
    variant="secondary"
    disabled={current >= count}
    onPress={() => (current += 1)}
  />
</Stack>
