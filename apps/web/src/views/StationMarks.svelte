<!--
  The seekers' marks on a station (02 §4.6): cleared, ruled out, suspect,
  photo matches, photo does not match. It sits in the station's details
  (`FeatureDetail`'s `actions`). One mark at a time: pressing the one that is
  on takes it off. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import { type AnnotationMark, ANNOTATION_MARKS } from "@jetlag/map";
  import { Chip, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";

  interface Props {
    /** The mark on this station now. */
    current: AnnotationMark | undefined;
    /** A mark was pressed; `undefined`: the mark was taken off. */
    onMark: (mark: AnnotationMark | undefined) => void;
  }

  const { current, onMark }: Props = $props();

  const label = (mark: AnnotationMark) => ref(`maps.annotation.mark.${mark}`);
</script>

<section class="marks" data-testid="station-marks" data-mark={current}>
  <Text msg={ref("game.map.marks.title")} role="caption" tone="secondary" as="h3" />
  <div class="row">
    {#each ANNOTATION_MARKS as mark (mark)}
      <span data-mark-button={mark}>
        <Chip
          label={label(mark)}
          selected={current === mark}
          onPress={() => onMark(current === mark ? undefined : mark)}
        />
      </span>
    {/each}
  </div>
  <Text msg={ref("game.map.marks.help")} role="footnote" tone="secondary" />
</section>

<style>
  .marks {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wp-space-200);
  }
</style>
