<!--
  The state layer (04 §3.2): hover, press, focus and the Android ripple, drawn
  over its parent. Put it as the first child of anything that can be pressed:
  the parent is the host, it must be positioned (`position: relative`) and it
  has the shape (`border-radius`), which the layer takes. See `state-layer.ts`
  for the options and what each look does.

  The overlay is `currentColor`; the host can set `--wp-state-layer-color` (a
  filled web button sets black, so hover darkens it) and the opacities
  `--wp-state-hover`, `--wp-state-press`, `--wp-state-focus` and
  `--wp-state-selected`. Hover, press, focus and ripples use opacity and
  transform only.

  The layer is drawn over the host's content by default, so content with a
  background of its own shows the state too. A host whose content is only
  text and icons on the host's own fill (a button) sets
  `--wp-state-layer-z: -1` and an isolated stacking context: the layer then
  sits between the fill and the label, so the label keeps its contrast.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import {
    createStateLayer,
    type RippleHandle,
    type StateLayerController,
    type StateLayerOptions,
    type StateLayerView,
  } from "./state-layer.ts";

  interface StateLayerProps extends StateLayerOptions {
    /**
     * A selector for the ancestor that gets the pointer, key and focus events,
     * when the layer is drawn on a part of that control (the pill behind a nav
     * bar icon). Default: the layer's parent.
     */
    listen?: string | undefined;
  }
  import type { RippleGeometry } from "./ripple.ts";

  const {
    look,
    inert,
    selected,
    ripple,
    morph,
    shape,
    ios,
    focus,
    keys,
    exclude,
    listen,
  }: StateLayerProps = $props();

  interface Ripple extends RippleGeometry {
    readonly id: number;
    released: boolean;
    expanded: boolean;
    fading: boolean;
  }

  let layer = $state<HTMLSpanElement>();
  let ripples = $state<Ripple[]>([]);
  let nextId = 0;

  const options = $derived<StateLayerOptions>({
    look,
    inert,
    selected,
    ripple,
    morph,
    shape,
    ios,
    focus,
    keys,
    exclude,
  });

  let controller: StateLayerController | undefined;

  // The controller reports from event handlers, and from focus events that
  // the browser fires while Svelte removes a focused host. Writing `$state`
  // there throws `state_unsafe_mutation`, so the layer's attributes are set
  // directly. The controller already leaves out what an inert host must not
  // show.
  function show(next: StateLayerView): void {
    if (layer === undefined) return;
    layer.toggleAttribute("data-hover", next.hover);
    layer.toggleAttribute("data-press", next.press);
    layer.toggleAttribute("data-focus", next.focus);
  }

  $effect(() => {
    const host = layer?.parentElement;
    if (host === null || host === undefined) return;
    const created = createStateLayer(
      host,
      {
        view: show,
        ripple: (geometry): RippleHandle => {
          const item: Ripple = {
            ...geometry,
            id: nextId++,
            released: false,
            expanded: false,
            fading: false,
          };
          ripples.push(item);
          const state = ripples[ripples.length - 1]!;
          return {
            release() {
              state.released = true;
              if (state.expanded) state.fading = true;
            },
          };
        },
      },
      untrack(() => options),
      (listen === undefined ? null : host.closest<HTMLElement>(listen)) ?? host,
    );
    controller = created;
    return () => {
      created.destroy();
      controller = undefined;
      ripples = [];
    };
  });

  $effect(() => {
    controller?.update(options);
    // An inert host (disabled or busy) shows nothing, also when it was
    // hovered or focused at the moment it became inert.
    if (options.inert === true) {
      show({ hover: false, press: false, focus: false });
    }
  });

  function ended(item: Ripple, event: AnimationEvent): void {
    if (event.animationName.endsWith("expand")) {
      item.expanded = true;
      if (item.released) item.fading = true;
    } else if (event.animationName.endsWith("fade")) {
      ripples = ripples.filter((r) => r.id !== item.id);
    }
  }
</script>

<span
  class="layer wp-state-layer"
  bind:this={layer}
  aria-hidden="true"
  data-selected={selected === true && !inert || undefined}
  data-ripple={(ripple ?? look === "android") || undefined}
>
  <span class="overlay wp-state-overlay"></span>
  {#each ripples as item (item.id)}
    <span
      class="ripple wp-ripple"
      data-fading={item.fading || undefined}
      style:--wp-ripple-left={item.left}
      style:--wp-ripple-top={item.top}
      style:--wp-ripple-size={item.size}
      onanimationend={(event) => ended(item, event)}
    ></span>
  {/each}
</span>

<style>
  .layer {
    --wp-layer-selected: 0;
    --wp-layer-focus: 0;
    --wp-layer-hover: 0;
    --wp-layer-press: 0;
    position: absolute;
    inset: 0;
    z-index: var(--wp-state-layer-z, auto);
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
  }

  /* Hover, press and focus are set from script (see `show`), so the
     selectors are global to stay out of Svelte's unused-selector check. */
  .layer[data-selected] {
    --wp-layer-selected: var(--wp-state-selected, 0.16);
  }

  .layer:global([data-focus]) {
    --wp-layer-focus: var(--wp-state-focus, 0.1);
  }

  .layer:global([data-hover]) {
    --wp-layer-hover: var(--wp-state-hover, 0.08);
  }

  .layer:global([data-press]) {
    --wp-layer-press: var(--wp-state-press, 0.12);
  }

  /* The ripple is the press on Android, so the overlay stays at hover level. */
  .layer:global([data-press])[data-ripple] {
    --wp-layer-press: var(--wp-state-hover, 0.08);
  }

  .overlay {
    position: absolute;
    inset: 0;
    background: var(--wp-state-layer-color, currentColor);
    opacity: max(
      var(--wp-layer-selected),
      var(--wp-layer-focus),
      var(--wp-layer-hover),
      var(--wp-layer-press)
    );
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  /* One circle per press, laid out at its final size (it reaches the farthest
     corner) and only scaled, so it is rasterised once and moves on the
     compositor. It is placed with the pointer's own coordinates, so it uses
     the physical left and top. The fade waits until the expansion is over and
     the press has ended (data-fading). */
  .ripple {
    position: absolute;
    left: calc(var(--wp-ripple-left) * 1px);
    top: calc(var(--wp-ripple-top) * 1px);
    inline-size: calc(var(--wp-ripple-size) * 1px);
    block-size: calc(var(--wp-ripple-size) * 1px);
    border-radius: 50%;
    background: color-mix(in srgb, var(--wp-state-layer-color, currentColor) 16%, transparent);
    transform-origin: center;
    will-change: transform, opacity;
    animation:
      expand var(--wp-motion-ripple-expand) cubic-bezier(0.2, 0, 0, 1) forwards,
      fade var(--wp-motion-ripple-fade) linear forwards paused;
  }

  .ripple[data-fading] {
    animation-play-state: running, running;
  }

  @keyframes expand {
    from {
      transform: scale(0.1);
    }

    to {
      transform: scale(1);
    }
  }

  @keyframes fade {
    from {
      opacity: 1;
    }

    to {
      opacity: 0;
    }
  }
</style>
