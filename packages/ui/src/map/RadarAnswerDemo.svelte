<!--
  Story harness for the answered radar: the seekers' map after a radar was
  answered, with what the answer rules out joined with the engine's mask for
  the same answer, crossed out as one shape. After a "yes" the rest of the
  map is crossed out, after a "no" the circle. It is not part of the design
  system.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import { FIT_PADDING } from "@jetlag/map";
  import { storyRadarAnswer, type StoryMap } from "../storydata-map.ts";
  import { getThemeContext } from "../context/theme.ts";
  import MapDemo from "./MapDemo.svelte";

  interface Props {
    map: StoryMap;
    answer: "yes" | "no";
  }

  const { map, answer }: Props = $props();

  const radar = $derived(storyRadarAnswer(map, answer));
  const camera = $derived({ bounds: radar.geometry.focus, padding: FIT_PADDING });
  const theme = getThemeContext();
</script>

<MapDemo
  {map}
  questions={[{ geometry: radar.geometry, mode: "result", viewer: "seeker" }]}
  questionTexts={[{ id: radar.geometry.id, text: mapMessages.question.radar }]}
  eliminated={radar.mask}
  candidates={radar.candidates}
  eliminatedShare={radar.share}
  remaining={{ remaining: radar.remaining, total: radar.total }}
  states={radar.stationStates}
  players={[]}
  zones={[]}
  {camera}
  legendOpen={theme.look === "web"}
  without={["stations", "transitLines"]}
/>
