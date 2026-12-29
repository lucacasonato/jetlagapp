<!--
  The scale bar (04 §5.7): a short bar with the length it stands for, in a
  round step (50 m, 200 m, 1 km; ft and mi in imperial units). The length is
  written by the shared distance formatter, so it follows the game's units
  (and outside a game the viewer's). It is worked out from the zoom and the
  latitude of the map's centre and follows the view while it moves, because a
  map of a place far from the equator covers less ground per pixel.

  MapView draws it at the bottom start, above the credits. It is a picture:
  the bar is hidden from assistive technology and the element carries the
  scale as its name ("Map scale: 200 metres"), which changes with the zoom.
  It takes no presses.

  It needs a `MapView` around it for the surface it follows.
-->
<script lang="ts">
  import type { CameraState } from "@jetlag/map";
  import { localeUnits } from "@jetlag/i18n";
  import { getMessagesContext } from "../context/messages.ts";
  import Text from "../foundations/Text.svelte";
  import { getMapViewContext } from "./map-context.ts";
  import { metresPerPixel, scaleBar } from "./scale-bar.ts";

  const view = getMapViewContext();
  const messages = getMessagesContext();

  let camera = $state<CameraState>();

  $effect(() => {
    const surface = view?.surface;
    if (surface === undefined) return;
    camera = surface.camera();
    return surface.watchView((next) => {
      camera = next;
    });
  });

  const units = $derived(
    messages.formatContext.units ?? localeUnits(messages.locale),
  );
  const bar = $derived(
    camera === undefined
      ? undefined
      : scaleBar(metresPerPixel(camera.center[1], camera.zoom), units),
  );
  const name = $derived(
    bar === undefined
      ? undefined
      : messages.resolve({ key: "maps.scale.a11y", params: { length: bar.length } }),
  );
</script>

{#if bar !== undefined}
  <div class="scale" role="img" aria-label={name} data-scale-bar data-scale={`${bar.length.value} ${bar.length.unit}`}>
    <span class="visual" aria-hidden="true">
      <Text msg={{ key: "maps.scale.label", params: { length: bar.length } }} role="caption" tone="inherit" numeric />
      <span class="bar" style:--bar-width="{bar.width}px"></span>
    </span>
  </div>
{/if}

<style>
  .scale {
    display: inline-flex;
    max-inline-size: 100%;
    pointer-events: none;
    user-select: none;
  }

  .visual {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding-block: 1px;
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
    background: color-mix(in srgb, var(--wp-sys-surface-raised) 88%, transparent);
    color: var(--wp-sys-text-secondary);
  }

  /* A line with a tick at each end, in the colour of the text. */
  .bar {
    display: block;
    margin-block-start: 1px;
    inline-size: var(--bar-width);
    block-size: 4px;
    box-sizing: border-box;
    border: 1.5px solid var(--wp-sys-border-strong);
    border-block-start: 0;
  }
</style>
