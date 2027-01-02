<!--
  Story harness for a question's page with its map: the card, where and when
  the seekers asked, and the radar on a crop of the Monaco map. While the
  question waits both outcomes show; once it is answered, the side the answer
  keeps. The hider and the seekers see the same public geometry. It is not
  part of the design system.
-->
<script lang="ts">
  import { askedFrom, askPreview, mapMessages } from "@jetlag/fixtures/messages";
  import { excludedBy, type QuestionOverlay, radarGeometry } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import Text from "../foundations/Text.svelte";
  import QuestionCard from "../questions/QuestionCard.svelte";
  import { hiderQuestion, seekerQuestion, storyQuestionClock } from "../questions/storydata.ts";
  import { storyAnchor, storyBorder, type StoryMap } from "../storydata-map.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import AnswerExplanationVisual from "./AnswerExplanationVisual.svelte";

  interface Props {
    map: StoryMap;
    viewer?: "seeker" | "hider";
  }

  const { map, viewer = "seeker" }: Props = $props();

  const RADIUS_M = 500;
  let answered = $state(true);
  const status = $derived(answered ? "answered" : "pending");
  const card = $derived(viewer === "hider" ? hiderQuestion(status, "radar") : seekerQuestion(status, "radar"));
  const askedAt = $derived(card.askedAt!);
  const overlay = $derived<QuestionOverlay>({
    viewer: "seeker",
    mode: answered ? "result" : "preview",
    askedAt,
    geometry: radarGeometry({
      id: "question-page",
      border: storyBorder(map),
      anchor: storyAnchor(map),
      radiusM: RADIUS_M,
      answer: "yes",
    }),
  });
  // Nothing is crossed out while the question waits for its answer.
  const excluded = $derived(excludedBy(overlay, storyBorder(map)));
</script>

<ClockStage start={storyQuestionClock()} scrub={false}>
  <div class="page">
    <div class="actions">
      <Button variant={answered ? "secondary" : "primary"} label={mapMessages.question.preview} onPress={() => (answered = false)} />
      <Button variant={answered ? "primary" : "secondary"} label={mapMessages.question.result} onPress={() => (answered = true)} />
    </div>
    <QuestionCard question={card} variant="full" now={storyQuestionClock()} />
    <div class="map" data-testid="question-map" data-mode={overlay.mode}>
      <div data-testid="asked-from">
        <Text msg={askedFrom(askedAt)} role="callout" tone="secondary" as="p" />
      </div>
      <AnswerExplanationVisual scene={map.scene} basemap={map.basemap} {overlay} {excluded} description={answered ? mapMessages.question.kept : askPreview(RADIUS_M)} />
    </div>
  </div>
</ClockStage>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    inline-size: min(40rem, calc(100vw - 2 * var(--wp-space-200)));
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }

  .map {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }
</style>
