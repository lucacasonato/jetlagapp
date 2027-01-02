<!--
  The buttons on the map (04 §5.7): zoom, my location, north, the whole game
  area, layers and legend, and for the seekers one that opens their drawing
  tools (`annotate`, never in a look's defaults). They only report presses.
  The screen moves the map (`MapHandle`) and owns what is open: `layersOpen`
  and `legendOpen` must be
  the open state the layer list and legend themselves bind, so a ✕, Escape
  or a press outside shows on the buttons too.

  Each look places them as its maps do. iOS: one rounded group at the top
  trailing corner, no zoom buttons (pinch). Android: round buttons, the map
  tools at the top end and my location at the bottom end, where the thumb
  is. Web: a group of square-cornered
  buttons at the top end, with zoom on top. A button is 48 px at least and
  has a name; the north button points at north and shows only when the map is
  turned, except on the web.

  My location is a toggle. When pressed it follows the player; the button
  shows a filled dot and is pressed, and a drag of the map ends it (the
  screen sets `following` to false). Without a fix it is disabled and says
  why.

  The group sits in the nearest positioned ancestor. `inline` leaves it in
  the flow.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import { defaultControls, type MapControl } from "./map.ts";

  interface Props {
    /** Which buttons, in order. Default: the look's own set. */
    controls?: readonly MapControl[] | undefined;
    /** Degrees the map is turned from north. */
    bearing?: number;
    following?: boolean;
    /** No location fix to go to. */
    locateDisabled?: boolean;
    canZoomIn?: boolean;
    canZoomOut?: boolean;
    layersOpen?: boolean;
    legendOpen?: boolean;
    /** The drawing tools are open (the annotate button is pressed). */
    annotateOpen?: boolean;
    placement?: "overlay" | "inline";
    onZoomIn?: (() => void) | undefined;
    onZoomOut?: (() => void) | undefined;
    onLocate?: (() => void) | undefined;
    onCompass?: (() => void) | undefined;
    onFit?: (() => void) | undefined;
    onLayers?: (() => void) | undefined;
    onLegend?: (() => void) | undefined;
    onAnnotate?: (() => void) | undefined;
    /** The layers button, for a popover to point at. */
    layersElement?: HTMLButtonElement | undefined;
    /** The legend button, for the legend to tell a press on it from one outside. */
    legendElement?: HTMLButtonElement | undefined;
  }

  let {
    controls,
    bearing = 0,
    following = false,
    locateDisabled = false,
    canZoomIn = true,
    canZoomOut = true,
    layersOpen = false,
    legendOpen = false,
    annotateOpen = false,
    placement = "overlay",
    onZoomIn,
    onZoomOut,
    onLocate,
    onCompass,
    onFit,
    onLayers,
    onLegend,
    onAnnotate,
    layersElement = $bindable(),
    legendElement = $bindable(),
  }: Props = $props();

  const look = useLook();
  const messages = getMessagesContext();

  const shown = $derived(controls ?? defaultControls(look.value));
  const turned = $derived(Math.abs(((bearing + 540) % 360) - 180) > 0.5);
  const noop = (): void => {};
  const has = (control: MapControl): boolean => shown.includes(control);
  const compassVisible = $derived(has("compass") && (look.value === "web" || turned));
  // One list in the order given: the groups are cut from it by look.
  const order = $derived(shown.filter((c) => c !== "compass" || compassVisible));
  const locateIcon = $derived<IconName>(following ? "map.locateFollow" : "map.locate");
</script>

{#snippet button(control: MapControl)}
  {#if control === "zoom"}
    <span class="item">
      <IconButton
        icon="ui.zoomIn"
        label={{ key: "maps.controls.zoomIn" }}
        disabled={!canZoomIn}
        onPress={onZoomIn ?? noop}
      />
    </span>
    <span class="item">
      <IconButton
        icon="ui.zoomOut"
        label={{ key: "maps.controls.zoomOut" }}
        disabled={!canZoomOut}
        onPress={onZoomOut ?? noop}
      />
    </span>
  {:else if control === "locate"}
    <span class="item"><IconButton
      icon={locateIcon}
      label={{ key: following ? "maps.controls.stopFollow" : "maps.controls.follow" }}
      selected={following}
      disabled={locateDisabled}
      disabledReason={{ key: "maps.controls.noFix" }}
      onPress={onLocate ?? noop}
    /></span>
  {:else if control === "compass"}
    <span class="item compass" style:--bearing={-bearing}>
      <IconButton icon="map.compass" label={{ key: "maps.controls.compass" }} onPress={onCompass ?? noop} />
    </span>
  {:else if control === "fit"}
    <span class="item"><IconButton icon="map.fit" label={{ key: "maps.controls.fit" }} onPress={onFit ?? noop} /></span>
  {:else if control === "layers"}
    <span class="item"><IconButton
      bind:element={layersElement}
      icon="map.layers"
      label={{ key: "maps.controls.layers" }}
      selected={layersOpen}
      onPress={onLayers ?? noop}
    /></span>
  {:else if control === "legend"}
    <span class="item"><IconButton
      bind:element={legendElement}
      icon="map.legend"
      label={{ key: "maps.controls.legend" }}
      selected={legendOpen}
      onPress={onLegend ?? noop}
    /></span>
  {:else if control === "annotate"}
    <span class="item"><IconButton
      icon="map.draw"
      label={{ key: "maps.controls.annotate" }}
      selected={annotateOpen}
      onPress={onAnnotate ?? noop}
    /></span>
  {/if}
{/snippet}

<div
  class="controls"
  role="group"
  aria-label={messages.resolve({ key: "maps.controls.label" })}
  data-look={look.value}
  data-placement={placement}
  data-map-overlay={placement === "overlay" || undefined}
>
  {#if look.value === "android"}
    <!-- Round buttons, each on its own. The map tools sit at the top end, as
         in Google Maps; my location and zoom stay at the bottom end, by the
         thumb. Five buttons in one stack covered too much of the map. -->
    <div class="side top">
      {#each order.filter((c) => c !== "locate" && c !== "zoom") as control (control)}
        <div class="cell">{@render button(control)}</div>
      {/each}
    </div>
    <div class="side bottom">
      {#each order.filter((c) => c === "locate" || c === "zoom") as control (control)}
        <div class="cell">{@render button(control)}</div>
      {/each}
    </div>
  {:else}
    <div class="cell">
      {#each order.filter((c) => c === "zoom") as control (control)}
        {@render button(control)}
      {/each}
    </div>
    {#if order.some((c) => c !== "zoom")}
      <div class="cell">
        {#each order.filter((c) => c !== "zoom") as control (control)}
          {@render button(control)}
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .controls {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    z-index: 2;
  }

  .controls[data-placement="overlay"] {
    position: absolute;
  }

  .cell {
    display: flex;
    flex-direction: column;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    border: var(--wp-elevation-2-border) solid var(--wp-sys-border-default);
  }

  .item {
    display: flex;
    justify-content: center;
  }

  /* Hairlines between the buttons of a group, straight across. */
  .cell > .item + .item {
    border-block-start: 1px solid color-mix(in srgb, var(--wp-sys-border-default) 30%, transparent);
  }

  .cell:empty {
    display: none;
  }

  /* iOS: a group at the top trailing corner, softly rounded. */
  .controls[data-look="ios"][data-placement="overlay"] {
    inset-block-start: var(--wp-space-300);
    inset-inline-end: var(--wp-space-300);
  }

  .controls[data-look="ios"] .cell {
    border-radius: var(--wp-radius-lg);
  }

  /* Android: tools at the top end, my location at the bottom end. */
  .controls[data-look="android"][data-placement="overlay"] {
    inset-block-start: var(--wp-space-400);
    inset-block-end: calc(var(--map-bottom, 0px) + var(--wp-space-400));
    inset-inline-end: var(--wp-space-400);
    justify-content: space-between;
    pointer-events: none;
  }

  .side {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    pointer-events: auto;
  }

  .side:empty {
    display: none;
  }

  .controls[data-look="android"] .cell {
    border-radius: var(--wp-radius-pill);
    border: 0;
  }

  .controls[data-look="android"] .cell > .item + .item {
    border-block-start: 0;
  }

  /* Web: square-cornered groups at the top end. */
  .controls[data-look="web"][data-placement="overlay"] {
    inset-block-start: var(--wp-space-300);
    inset-inline-end: var(--wp-space-300);
  }

  .controls[data-look="web"] .cell {
    border-radius: var(--wp-radius-sm);
  }

  .compass :global(.icon) {
    rotate: calc(var(--bearing, 0) * 1deg);
  }
</style>
