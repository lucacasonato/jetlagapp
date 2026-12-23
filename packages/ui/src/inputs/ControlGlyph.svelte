<!--
  The small marks inside controls: a check, a dash, plus and minus, a chevron,
  a cross, a magnifier and an alert. They are drawn here because they are part
  of how a control works, and are always hidden from assistive technology: the
  control carries the name and the state. The sprite has only game icons;
  chrome icons move to it with the icon pipeline (04 §2.7).
-->
<script lang="ts">
  import { GLYPH_PATHS, type GlyphName } from "./glyphs.ts";

  interface Props {
    name: GlyphName;
  }

  const { name }: Props = $props();
</script>

<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d={GLYPH_PATHS[name]} />
</svg>

<style>
  .glyph {
    flex: none;
    inline-size: var(--wp-glyph-size, var(--wp-size-icon-sm));
    block-size: var(--wp-glyph-size, var(--wp-size-icon-sm));
    fill: none;
    stroke: currentColor;
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
