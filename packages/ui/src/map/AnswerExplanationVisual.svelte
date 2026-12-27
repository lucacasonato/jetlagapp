<!--
  Shows why a question was answered the way it was, as the rulebook's diagram
  does (04 §5.9.13, §2.2.7 O2): the game border, the dashed radius or dividing
  line, a star where the seekers asked, a dot for each feature the question
  used, and the regions filled and labelled in capitals. A crop of the map, so
  it sits in a card, a panel or a feed item.

  The viewer decides what is drawn. A seeker sees the side of the answer and
  "Hider is in this area". The hider sees the same and their own dot, "Hider
  is here"; that dot only arrives inside a `HiderPrivate` overlay (D6). A
  preview draws both outcomes so the seekers can see what each answer would
  mean.

  The picture is not interactive and its canvas is hidden from assistive
  technology: the sentence under it (`description`, from the caller) is the
  text alternative, and says what the diagram shows in the room's units.
-->
<script lang="ts">
  import { type BasemapSource, FIT_PADDING, type MapLayerId, type MapScene, type QuestionOverlay } from "@jetlag/map";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import MapView from "./MapView.svelte";

  interface Props {
    /** The map version the question was asked on (its border is drawn). */
    scene: MapScene;
    /** The question's geometry for this viewer. */
    overlay: QuestionOverlay;
    /** What the diagram shows, in words. */
    description: TextContent;
    basemap?: BasemapSource | null | undefined;
    /** `mini` is a thumbnail for lists, `full` the diagram of a panel. */
    variant?: "mini" | "full";
  }

  const { scene, overlay, description, basemap = null, variant = "full" }: Props = $props();

  // The border and the question's shapes: stations and transit would compete
  // with the diagram.
  const visible: ReadonlySet<MapLayerId> = new Set<MapLayerId>(["border", "questions"]);
  const camera = $derived({ bounds: overlay.geometry.focus, padding: variant === "mini" ? FIT_PADDING / 4 : FIT_PADDING / 2 });

  // The frame has the shape of the region, so the crop stops at the game
  // border instead of showing what lies outside it. Limits keep it a card.
  const shape = $derived.by(() => {
    const [w, s, e, n] = overlay.geometry.focus;
    const flat = ((e - w) * Math.cos(((s + n) / 2) * Math.PI / 180)) / (n - s);
    return flat < 1.2 ? "tall" : flat < 1.6 ? "even" : "wide";
  });

  const captionId = $props.id();
</script>

<figure class="visual" data-variant={variant} data-viewer={overlay.viewer} data-mode={overlay.mode} aria-labelledby={captionId}>
  <div class="frame" data-shape={shape}>
    <MapView {scene} {basemap} {visible} questions={[overlay]} {camera} interactive={false} label={description} />
  </div>
  <figcaption id={captionId}>
    <Text msg={description} role="callout" />
  </figcaption>
</figure>

<style>
  .visual {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    inline-size: 100%;
    margin: 0;
  }

  .frame {
    position: relative;
    box-sizing: border-box;
    inline-size: 100%;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    border: var(--wp-border-frame-chip) solid var(--wp-map-border-game);
    border-radius: var(--wp-radius-md);
  }

  .frame[data-shape="tall"] {
    aspect-ratio: 1.1;
  }

  .frame[data-shape="wide"] {
    aspect-ratio: 1.6;
  }

  .visual[data-variant="mini"] .frame {
    aspect-ratio: 1.6;
    border-width: var(--wp-border-outline);
  }

  .visual[data-variant="mini"] .frame[data-shape="tall"] {
    aspect-ratio: 1.4;
  }

  .visual[data-variant="mini"] .frame[data-shape="wide"] {
    aspect-ratio: 2;
  }

  .frame :global(.view) {
    min-block-size: 0;
  }

  figcaption {
    padding-inline: var(--wp-space-050);
  }
</style>
