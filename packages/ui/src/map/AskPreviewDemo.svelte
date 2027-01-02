<!--
  Story harness for the ask preview: a custom radar in the composer, with the
  circle it would draw around the seekers on a crop of the Monaco map, above
  the cost and the send button. The stepper changes the radius and the
  picture follows. It is not part of the design system.
-->
<script lang="ts">
  import { askPreview } from "@jetlag/fixtures/messages";
  import { outcomeExclusions, type QuestionOverlay, radarGeometry } from "@jetlag/map";
  import QuestionComposer from "../questions/QuestionComposer.svelte";
  import { storyAnchor, storyBorder, type StoryMap } from "../storydata-map.ts";
  import AnswerExplanationVisual from "./AnswerExplanationVisual.svelte";

  interface Props {
    map: StoryMap;
  }

  const { map }: Props = $props();

  let radius = $state(450);
  const overlay = $derived<QuestionOverlay>({
    viewer: "seeker",
    mode: "preview",
    geometry: radarGeometry({
      id: "ask-preview",
      border: storyBorder(map),
      anchor: storyAnchor(map),
      radiusM: radius,
      answer: "yes",
    }),
  });
  // One picture per answer, each crossing out what that answer would rule out.
  const outcomes = $derived(
    outcomeExclusions(overlay.geometry, storyBorder(map)).map((o) => ({
      label: { key: `maps.diagram.label.${o.label}` },
      excluded: o.excluded,
    })),
  );
</script>

<div class="sheet">
  <QuestionComposer
    bare
    question={{ id: "radar.choose", category: "radar", distance: { unit: "m", value: radius } }}
    state="valid"
    customDistance={{ value: radius, unit: "m", min: 200, max: 1000, step: 50 }}
    costPreview={{ cost: { draw: 2, keep: 1 }, repetition: 1 }}
    onDistanceChange={(next) => (radius = next)}
    onSend={() => {}}
  >
    {#snippet preview()}
      <div data-testid="ask-preview" data-radius={radius}>
        <AnswerExplanationVisual scene={map.scene} basemap={map.basemap} {overlay} description={askPreview(radius)} {outcomes} variant="mini" />
      </div>
    {/snippet}
  </QuestionComposer>
</div>

<style>
  .sheet {
    inline-size: min(28rem, calc(100vw - 2 * var(--wp-space-200)));
  }
</style>
