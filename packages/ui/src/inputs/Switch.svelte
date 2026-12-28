<!--
  An on or off setting (04 §5.2). A real checkbox with `role="switch"`, so
  assistive technology says "on" or "off", and the whole row, label included,
  is the target. The state is also drawn without colour: the thumb sits at the
  start when off and at the end when on, and on Android it carries a check.

  iOS: a 51 by 31 capsule with a white thumb that stretches while pressed.
  Android: a Material 3 switch; the thumb is small when off, large when on and
  larger while pressed, with a halo (the state layer) around it. Web: the same
  capsule as iOS, slimmer, with the halo.

  The thumb is a fixed box that only moves and scales (compositor only). The
  halo is the state layer of the row, reshaped to a circle around the thumb.
-->
<script lang="ts">
  import { useHaptics } from "../context/haptics.ts";
  import { useLook } from "../context/look.ts";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";

  interface Props {
    label: TextContent;
    description?: TextContent | undefined;
    checked?: boolean;
    disabled?: boolean;
    onChange?: ((checked: boolean) => void) | undefined;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    description,
    checked = $bindable(false),
    disabled = false,
    onChange,
    element = $bindable(),
  }: Props = $props();

  const haptics = useHaptics();
  const look = useLook();
  const descriptionId = $props.id();
</script>

<label class="row" data-look={look.value} data-disabled={disabled || undefined} data-on={checked || undefined}>
  <StateLayer look={look.value} inert={disabled || look.value === "ios"} ripple={false} />
  <span class="text">
    <Text msg={label} />
    {#if description !== undefined}
      <Text id={descriptionId} msg={description} role="footnote" tone="secondary" />
    {/if}
  </span>
  <span class="control">
    <input
      bind:this={element}
      bind:checked
      class="native"
      type="checkbox"
      role="switch"
      {disabled}
      aria-describedby={description === undefined ? undefined : descriptionId}
      onchange={() => {
        haptics.selection();
        onChange?.(checked);
      }}
    />
    <span class="track" aria-hidden="true"></span>
    <span class="thumb" aria-hidden="true">
      <span class="knob"></span>
      {#if look.value === "android"}
        <span class="glyph"><ControlGlyph name="check" /></span>
      {/if}
    </span>
  </span>
</label>

<style>
  .row {
    /* Geometry per look. The thumb box is 28 px (Android) or the thumb itself;
       `--c` is the distance of the thumb's centre from the near edge of the
       track when off, `--c-on` from the far edge when on. */
    --w: 52px;
    --h: 32px;
    --box: 28px;
    --c-off: 16px;
    --c-on: 16px;
    --halo: 40px;
    --off-track: color-mix(in srgb, var(--wp-sys-border-default) 35%, var(--wp-sys-surface-base));
    --off-thumb: var(--wp-ref-white);
    --on-thumb: var(--wp-on-accent-solid);
    --knob-off: 1;
    --knob-on: 1;
    --knob-press: 1;
    --stretch: 1;
    --dir: 1;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-100);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .row:dir(rtl) {
    --dir: -1;
  }

  .row[data-look="ios"] {
    --w: 51px;
    --h: 31px;
    --box: 27px;
    --c-off: 15.5px;
    --c-on: 15.5px;
    --stretch: 1.18;
  }

  .row[data-look="web"] {
    --w: 42px;
    --h: 24px;
    --box: 18px;
    --c-off: 12px;
    --c-on: 12px;
    --halo: 36px;
  }

  /* Android: outlined track when off, a small thumb that grows when on and
     again while pressed. */
  .row[data-look="android"] {
    --off-track: var(--wp-sys-surface-sunken);
    --off-thumb: var(--wp-sys-border-default);
    --knob-off: 0.5714;
    --knob-on: 0.8571;
    --knob-press: 1;
  }

  .text {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-inline-size: 0;
    overflow-wrap: break-word;
  }

  .control {
    position: relative;
    display: inline-flex;
    flex: none;
    inline-size: var(--w);
    block-size: var(--h);
  }

  .native {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }

  .track {
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    border-radius: var(--wp-radius-pill);
    background: var(--off-track);
    color: var(--wp-accent-solid);
    transition: background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .row[data-look="android"] .track {
    border: 2px solid var(--wp-sys-border-default);
  }

  .native:checked ~ .track {
    background: var(--wp-accent-solid);
    border-color: var(--wp-accent-solid);
  }

  /* The thumb box is centred in the track on the block axis and moved on the
     inline axis. */
  .thumb {
    --x: calc(var(--c-off) - var(--box) / 2);
    position: absolute;
    inset-block-start: calc((var(--h) - var(--box)) / 2);
    inset-inline-start: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--box);
    block-size: var(--box);
    translate: calc(var(--x) * var(--dir)) 0;
    pointer-events: none;
    transition: translate var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
  }

  .native:checked ~ .thumb {
    --x: calc(var(--w) - var(--c-on) - var(--box) / 2);
  }

  .knob {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: var(--off-thumb);
    scale: var(--knob-off);
    box-shadow: var(--wp-elevation-1-shadow);
    transition:
      scale var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .row[data-look="android"] .knob,
  .row[data-look="web"] .knob {
    box-shadow: none;
  }

  /* The on thumb takes the colour that reads on the accent: white on the
     dark neutral accent, dark on the light accent of the dark theme, so the
     thumb never disappears into the track. */
  .native:checked ~ .thumb .knob {
    background: var(--on-thumb);
    scale: var(--knob-on);
  }

  /* iOS stretches the thumb toward the way it is going; Android grows it. */
  .row[data-look="ios"] .knob {
    transform-origin: 0% 50%;
  }

  .row[data-look="ios"] .native:checked ~ .thumb .knob {
    transform-origin: 100% 50%;
  }

  .row[data-look="ios"]:dir(rtl) .knob {
    transform-origin: 100% 50%;
  }

  .row[data-look="ios"]:dir(rtl) .native:checked ~ .thumb .knob {
    transform-origin: 0% 50%;
  }

  .row[data-look="ios"]:not([data-disabled]):active .knob {
    scale: var(--stretch) 1;
  }

  .row[data-look="android"]:not([data-disabled]):active .knob {
    scale: var(--knob-press);
  }

  /* The check in the Android thumb. */
  .glyph {
    position: relative;
    display: inline-flex;
    color: var(--wp-accent-solid);
    opacity: 0;
    --wp-glyph-size: 16px;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .native:checked ~ .thumb .glyph {
    opacity: 1;
  }

  /* The halo: the row's state layer, a circle around the thumb. */
  .row :global(.wp-state-layer) {
    inset: auto;
    inset-block-start: calc(50% - var(--halo) / 2);
    inset-inline-end: calc(var(--w) - var(--c-off) - var(--halo) / 2);
    inline-size: var(--halo);
    block-size: var(--halo);
    border-radius: 50%;
    transition: inset-inline-end var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
    --wp-state-layer-color: var(--wp-sys-text-secondary);
  }

  .row[data-on] :global(.wp-state-layer) {
    inset-inline-end: calc(var(--c-on) - var(--halo) / 2);
    --wp-state-layer-color: var(--wp-accent-solid);
  }

  .native:focus-visible ~ .track {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .row[data-disabled] {
    cursor: not-allowed;
  }

  .row[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-disabled);
  }

  .row[data-disabled] .control {
    opacity: 0.45;
  }

  @media (prefers-reduced-motion: reduce) {
    .thumb,
    .knob,
    .row :global(.wp-state-layer) {
      transition: none;
    }
  }
</style>
