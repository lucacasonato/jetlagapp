<!--
  Story harness for RunTimeline: buttons that switch the viewer and reveal the
  run. The events are the real ones of a played run, projected by the rules
  for each viewer, so what a seeker gets before the reveal is what the server
  would send.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { resultsMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import type { ViewerRole } from "../context/game.ts";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { storyRunEvents } from "../storydata-results.ts";
  import RunTimeline from "./RunTimeline.svelte";

  interface Props {
    viewer?: ViewerRole;
    revealed?: boolean;
  }

  const { viewer: first = "seeker", revealed: opened = false }: Props = $props();

  let viewer = $state<ViewerRole>(untrack(() => first));
  let revealed = $state(untrack(() => opened));

  const stream = $derived(storyRunEvents(viewer, revealed));
</script>

<Stack gap="400">
  <Inline gap="200" wrap>
    <Button label={resultsMessages.action.hider} variant="secondary" onPress={() => (viewer = "hider")} />
    <Button label={resultsMessages.action.seeker} variant="secondary" onPress={() => (viewer = "seeker")} />
    <Button label={resultsMessages.action.reveal} variant="secondary" onPress={() => (revealed = true)} />
  </Inline>
  <div data-testid="timeline" data-viewer={viewer} data-revealed={revealed}>
    <RunTimeline events={stream.events} startedAt={stream.startedAt} {viewer} {revealed} />
  </div>
</Stack>
