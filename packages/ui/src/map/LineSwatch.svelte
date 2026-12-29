<!--
  A short piece of a transit line, drawn as the map draws the line: the
  line's colour (the map's fallback when it has none), its width, its ends
  and its casing in the ground colour, all from the map's own line style
  (`transitLineLook`), shown twice as wide so it reads at text size. 24 px
  long, centred on the text beside it. Decorative: the line's name says it.
-->
<script lang="ts">
  import { transitLineLook } from "@jetlag/map";

  interface Props {
    mode: string;
    /** `#rrggbb`, or empty for the map's fallback colour. */
    color: string;
  }

  const { mode, color }: Props = $props();

  /** The swatch magnifies the map's line, so a thin bus line still reads. */
  const SCALE = 2;
  const LENGTH = 24;
  const look = $derived(transitLineLook(mode));
  const height = $derived(Math.ceil(look.casingWidth * SCALE) + 2);
  const y = $derived(height / 2);
  // A round end reaches past the line's end by half its width: keep it inside.
  const inset = $derived(look.cap === "round" ? (look.casingWidth * SCALE) / 2 : 0);
</script>

<svg
  class="swatch"
  data-mode={mode}
  width={LENGTH}
  {height}
  viewBox="0 0 {LENGTH} {height}"
  aria-hidden="true"
  style:--line-colour={color === "" ? undefined : color}
>
  <line
    class="casing"
    x1={inset}
    x2={LENGTH - inset}
    y1={y}
    y2={y}
    stroke-width={look.casingWidth * SCALE}
    stroke-linecap={look.cap}
  />
  <line
    class="line"
    x1={inset}
    x2={LENGTH - inset}
    y1={y}
    y2={y}
    stroke-width={look.width * SCALE}
    stroke-linecap={look.cap}
    stroke-opacity={look.opacity}
  />
</svg>

<style>
  .swatch {
    display: block;
    flex: none;
  }

  .casing {
    stroke: var(--wp-map-base-land);
  }

  .line {
    stroke: var(--line-colour, var(--wp-map-border-game));
  }
</style>
