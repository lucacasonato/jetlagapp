<!--
  Story harness for the elimination mask (DS-10b): the mask and the edge of the
  possible area come from the geo engine on the Monaco map, and buttons ask the
  seekers' questions one by one. It is not part of the design system.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import { storyElimination, type StoryMap } from "../storydata-map.ts";
  import { getThemeContext } from "../context/theme.ts";
  import MapDemo from "./MapDemo.svelte";

  interface Props {
    map: StoryMap;
    /** Questions asked at the start (0 to 3). */
    steps?: number;
    candidates?: boolean;
  }

  const { map, steps: start = 2, candidates = true }: Props = $props();

  let asked = $state<number | undefined>();
  const steps = $derived(asked ?? start);
  const result = $derived(storyElimination(map, steps));

  // On a phone the legend is a sheet that covers the map: it starts closed.
  const theme = getThemeContext();
</script>

<div class="actions">
  <Button
    variant="secondary"
    label={mapMessages.question.next}
    disabled={steps >= 3}
    onPress={() => (asked = steps + 1)}
  />
  <Button variant="ghost" label={mapMessages.question.again} onPress={() => (asked = 0)} />
</div>

<MapDemo
  {map}
  eliminated={result.mask}
  candidates={candidates ? result.candidates : undefined}
  eliminatedShare={result.share}
  remaining={{ remaining: result.remaining, total: result.total }}
  states={result.stationStates}
  players={[]}
  zones={[]}
  legendOpen={theme.look === "web"}
/>

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    margin-block-end: var(--wp-space-200);
  }
</style>
