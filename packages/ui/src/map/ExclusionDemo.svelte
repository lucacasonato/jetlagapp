<!--
  Story harness for what the answers rule out: the seekers' questions on the
  Monaco map, with the ruled-out area crossed out as one hatched shape and
  nothing over the area where the hider can still be. It is not part of the
  design system.
-->
<script lang="ts">
  import { type ExclusionStory, storyExclusion, type StoryMap } from "../storydata-map.ts";
  import { getThemeContext } from "../context/theme.ts";
  import MapDemo from "./MapDemo.svelte";

  interface Props {
    map: StoryMap;
    story: ExclusionStory;
  }

  const { map, story }: Props = $props();

  const shown = $derived(storyExclusion(map, story));
  // On a phone the legend is a sheet that covers the map: it starts closed.
  const theme = getThemeContext();
</script>

<MapDemo
  {map}
  players={[]}
  zones={[]}
  questions={shown.questions}
  camera={shown.camera}
  legendOpen={theme.look === "web"}
  without={["stations", "transitLines"]}
/>
