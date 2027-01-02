<!--
  Story harness for AnswerExplanationVisual (DS-10b): one or all of the six
  diagrams on the Monaco map. It is not part of the design system.
-->
<script lang="ts">
  import { mapMessages } from "@jetlag/fixtures/messages";
  import { excludedBy, type OverlayMode, outcomeExclusions, type QuestionVariant } from "@jetlag/map";
  import { storyBorder, storyOverlay, type StoryMap, type StoryView, storyQuestion } from "../storydata-map.ts";
  import AnswerExplanationVisual from "./AnswerExplanationVisual.svelte";

  interface Props {
    map: StoryMap;
    /** One question, or all six when absent. */
    variant?: QuestionVariant | undefined;
    mode?: OverlayMode;
    viewer?: StoryView;
    size?: "mini" | "full";
  }

  const { map, variant, mode = "result", viewer = "seeker", size = "full" }: Props = $props();

  const ALL: readonly QuestionVariant[] = ["radar", "thermometer", "voronoi", "measuring", "tentacle", "divisionMatch"];
  const shown = $derived(variant === undefined ? ALL : [variant]);
  const border = $derived(storyBorder(map));
  // A preview shows one picture per answer; a result crosses out what it rules out.
  const outcomesOf = (each: QuestionVariant) =>
    mode === "preview"
      ? outcomeExclusions(storyQuestion(map, each), border).map((o) => ({
          label: { key: `maps.diagram.label.${o.label}` },
          excluded: o.excluded,
        }))
      : [];
</script>

<div class="grid" data-count={shown.length}>
  {#each shown as each (each)}
    <AnswerExplanationVisual
      scene={map.scene}
      basemap={map.basemap}
      overlay={storyOverlay(storyQuestion(map, each), mode, viewer)}
      excluded={excludedBy(storyOverlay(storyQuestion(map, each), mode, viewer), border)}
      outcomes={outcomesOf(each)}
      description={mapMessages.question[each]}
      variant={size}
    />
  {/each}
</div>

<style>
  .grid {
    display: grid;
    gap: var(--wp-space-300);
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
    inline-size: 100%;
    /* The frame sizes to its content: a width of its own keeps the grid on a phone. */
    max-inline-size: min(60rem, calc(100vw - 2 * var(--wp-space-200)));
  }

  .grid[data-count="1"] {
    grid-template-columns: minmax(0, 28rem);
  }

  .grid > :global(*) {
    min-inline-size: 0;
  }
</style>
