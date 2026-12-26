<!--
  A value in a range: the radar distance, a number of rocks (04 §5.2). A real
  range input, so the arrow, Home, End and Page keys work. Dragging is never
  the only way: minus and plus buttons step the value (`steppers`). The
  value is spoken and shown through `format`, which returns a message (use a
  formatter for numbers, units and durations), so it follows the locale and
  the game's unit system. The default shows the number.

  `marks` are values drawn as ticks on the track, at the same positions the
  handle takes (the centre of the handle), so a discrete step lines up with
  its tick. The visible track, ticks and handle are drawn here and the range
  input lies over them, transparent, with a thumb of the same width: it
  decides where the handle goes and takes the pointer and the keys.

  iOS: a thin track and a white thumb. Android: a thick Material 3 Expressive
  track with a gap around a narrow handle that narrows further while it is
  dragged. Web: a calm track with a ringed thumb and a halo on hover and press.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getFormatters } from "../format/context.ts";
  import { useLook } from "../context/look.ts";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import { type TextContent, userText } from "../msg.ts";
  import { percent, snap, stepBy } from "./slider.ts";
  import StepButton from "./StepButton.svelte";

  interface Props {
    label: TextContent;
    min?: number;
    max?: number;
    step?: number;
    value?: number;
    marks?: readonly number[];
    /** The text for a value. Defaults to the number in the locale. */
    format?: ((value: number) => TextContent) | undefined;
    /** Show the minus and plus buttons. */
    steppers?: boolean;
    disabled?: boolean;
    onChange?: ((value: number) => void) | undefined;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    min = 0,
    max = 100,
    step = 1,
    value = $bindable(0),
    marks = [],
    format,
    steppers = true,
    disabled = false,
    onChange,
    element = $bindable(),
  }: Props = $props();

  const messages = getMessagesContext();
  const formatters = getFormatters();
  const look = useLook();
  const labelId = $props.id();

  const shown = $derived(format?.(value) ?? userText(formatters.count(value)));
  const fill = $derived(percent(value, min, max));

  function set(next: number): void {
    const snapped = snap(next, min, max, step);
    if (snapped === value) return;
    value = snapped;
    onChange?.(snapped);
  }
</script>

<div class="slider" data-look={look.value} data-disabled={disabled || undefined}>
  <div class="head">
    <label class="label" for={`${labelId}-range`}><Text msg={label} role="label" tone="secondary" /></label>
    <Text msg={shown} role="callout" numeric />
  </div>
  <div class="body">
    {#if steppers}
      <StepButton compact direction={-1} subject={label} disabled={disabled || value <= min} onPress={() => set(stepBy(value, -1, min, max, step))} />
    {/if}
    <div class="track" style:--p={fill / 100}>
      <StateLayer look={look.value} inert={disabled || look.value !== "web"} ripple={false} />
      <input
        bind:this={element}
        class="range"
        id={`${labelId}-range`}
        type="range"
        {min}
        {max}
        {step}
        {disabled}
        {value}
        aria-valuetext={messages.resolve(shown)}
        oninput={(event) => set(event.currentTarget.valueAsNumber)}
      />
      <span class="rail" aria-hidden="true">
        <span class="inactive"></span>
        <span class="active"></span>
        {#each marks as mark (mark)}
          <span class="tick" data-on={mark <= value || undefined} style:--at={percent(mark, min, max) / 100}></span>
        {/each}
        <span class="handle"></span>
      </span>
    </div>
    {#if steppers}
      <StepButton compact direction={1} subject={label} disabled={disabled || value >= max} onPress={() => set(stepBy(value, 1, min, max, step))} />
    {/if}
  </div>
</div>

<style>
  .slider {
    display: grid;
    gap: var(--wp-space-100);
    min-inline-size: 0;
  }

  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .body {
    display: flex;
    align-items: center;
    gap: var(--wp-space-200);
  }

  /* `--thumb` is the width of the native thumb and of the handle: the handle's
     centre is at thumb / 2 + (width - thumb) * p, as the native thumb's is. */
  .track {
    --thumb: 28px;
    --h: 4px;
    --cut: 0px;
    --tick: 2px;
    --track-off: color-mix(in srgb, var(--wp-sys-border-default) 30%, transparent);
    --x: calc(var(--thumb) / 2 + (100% - var(--thumb)) * var(--p));
    position: relative;
    flex: 1;
    min-inline-size: 0;
    block-size: var(--wp-size-target-min);
  }

  .slider[data-look="web"] .track {
    --thumb: 20px;
    --h: 6px;
    --track-off: color-mix(in srgb, var(--wp-sys-border-default) 35%, transparent);
  }

  /* M3 Expressive: a 16 px track, a 4 px handle, 6 px of gap around it. */
  .slider[data-look="android"] .track {
    --thumb: 4px;
    --h: 16px;
    --cut: 6px;
    --tick: 4px;
    --track-off: var(--wp-accent-container);
  }

  .range {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    padding: 0;
    background: transparent;
    opacity: 0;
    cursor: pointer;
    appearance: none;
    -webkit-appearance: none;
  }

  .range:focus-visible {
    outline: none;
  }

  .range::-webkit-slider-runnable-track {
    block-size: 100%;
    background: transparent;
  }

  .range::-webkit-slider-thumb {
    appearance: none;
    -webkit-appearance: none;
    inline-size: var(--thumb);
    block-size: 100%;
    border: 0;
    background: transparent;
  }

  .range::-moz-range-track {
    block-size: 100%;
    background: transparent;
  }

  .range::-moz-range-thumb {
    inline-size: var(--thumb);
    block-size: 100%;
    border: 0;
    background: transparent;
  }

  .rail {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .inactive,
  .active,
  .tick,
  .handle {
    position: absolute;
    inset-block-start: 50%;
    translate: 0 -50%;
  }

  .inactive,
  .active {
    block-size: var(--h);
  }

  /* Without a gap the inactive track runs under the whole bar. */
  .inactive {
    inset-inline: 0;
    border-radius: var(--wp-radius-pill);
    background: var(--track-off);
  }

  .active {
    inset-inline-start: 0;
    inline-size: max(0px, calc(var(--x) - var(--cut)));
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-solid);
  }

  .tick {
    inset-inline-start: calc(var(--thumb) / 2 + (100% - var(--thumb)) * var(--at) - var(--tick) / 2);
    inline-size: var(--tick);
    block-size: calc(var(--h) + 6px);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-text-tertiary);
    opacity: 0.7;
  }

  .handle {
    inset-inline-start: calc((100% - var(--thumb)) * var(--p));
    inline-size: var(--thumb);
    block-size: var(--thumb);
    border-radius: 50%;
    /* iOS: the thumb is white in every theme, lifted by its shadow. */
    background: var(--wp-ref-white);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .slider[data-look="web"] .handle {
    background: var(--wp-accent-solid);
    box-shadow: 0 0 0 3px var(--wp-sys-surface-raised), var(--wp-elevation-1-shadow);
  }

  /* Android: the inactive track stops short of the handle on both sides. */
  .slider[data-look="android"] .inactive {
    inset-inline-start: calc(var(--x) + var(--cut));
    inline-size: auto;
    border-radius: var(--wp-radius-pill);
    border-start-start-radius: 2px;
    border-end-start-radius: 2px;
  }

  .slider[data-look="android"] .active {
    border-start-end-radius: 2px;
    border-end-end-radius: 2px;
  }

  /* The ticks are dots inside the track. */
  .slider[data-look="android"] .tick {
    block-size: var(--tick);
    opacity: 1;
    background: var(--wp-accent-solid);
  }

  .slider[data-look="android"] .tick[data-on] {
    background: var(--wp-on-accent-solid);
    opacity: 0.8;
  }

  .slider[data-look="android"] .handle {
    block-size: 44px;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-solid);
    box-shadow: none;
    transition: scale var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .slider[data-look="android"] .range:active:not(:disabled) ~ .rail .handle {
    scale: 0.5 1;
  }

  .slider[data-look="web"] .range:active:not(:disabled) ~ .rail .handle {
    scale: 1.1;
  }

  /* The ring is the keyboard's: it follows the handle. */
  .track:has(.range:focus-visible) .handle {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  /* The web halo is the state layer, a circle on the handle. */
  .track :global(.wp-state-layer) {
    inset: auto;
    inset-block-start: calc(50% - 18px);
    inset-inline-start: calc(var(--x) - 18px);
    inline-size: 36px;
    block-size: 36px;
    border-radius: 50%;
    --wp-state-layer-color: var(--wp-accent-solid);
  }

  .slider[data-disabled] .rail {
    opacity: 0.45;
  }

  .slider[data-disabled] .range {
    cursor: not-allowed;
  }
</style>
