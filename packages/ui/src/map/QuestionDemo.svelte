<!--
  Story harness for the question overlays (DS-10b): one question drawn on the
  Monaco map, with buttons for the preview and the result and for who is
  looking. It is not part of the design system.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import { FIT_PADDING, type OverlayMode, type QuestionVariant } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import { storyOverlay, type StoryMap, type StoryView, storyQuestion } from "../storydata-map.ts";
  import { getThemeContext } from "../context/theme.ts";
  import MapDemo from "./MapDemo.svelte";

  interface Props {
    map: StoryMap;
    variant: QuestionVariant;
    mode?: OverlayMode;
    viewer?: StoryView;
  }

  const { map, variant, mode: start = "preview", viewer: first = "seeker" }: Props = $props();

  let chosenMode = $state<OverlayMode | undefined>();
  let chosenViewer = $state<StoryView | undefined>();
  const mode = $derived(chosenMode ?? start);
  const viewer = $derived(chosenViewer ?? first);

  const geometry = $derived(storyQuestion(map, variant));
  const overlay = $derived(storyOverlay(geometry, mode, viewer));
  const camera = $derived({ bounds: geometry.focus, padding: FIT_PADDING });

  // On a phone the legend is a sheet that covers the map: it starts closed.
  const theme = getThemeContext();
</script>

<div class="actions">
  <Button
    variant={mode === "preview" ? "primary" : "secondary"}
    label={mapMessages.question.preview}
    onPress={() => (chosenMode = "preview")}
  />
  <Button
    variant={mode === "result" ? "primary" : "secondary"}
    label={mapMessages.question.result}
    onPress={() => (chosenMode = "result")}
  />
  <Button
    variant="ghost"
    label={viewer === "seeker" ? mapMessages.action.hiderView : mapMessages.action.seekerView}
    onPress={() => (chosenViewer = viewer === "seeker" ? "hider" : "seeker")}
  />
</div>

<MapDemo
  {map}
  view={viewer}
  players={[]}
  zones={[]}
  questions={[overlay]}
  questionTexts={[{ id: geometry.id, text: mapMessages.question[variant] }]}
  {camera}
  legendOpen={theme.look === "web"}
  without={["stations", "transitLines"]}
/>

<style>
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
    margin-block-end: var(--wp-space-200);
  }
</style>
