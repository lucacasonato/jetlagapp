<!--
  A value in a range: the radar distance, a number of rocks (04 §5.2). A real
  range input, so the arrow, Home, End and Page keys work. Dragging is never
  the only way: minus and plus buttons step the value (`steppers`). The
  value is spoken and shown through `format`, which returns a message (use a
  formatter for numbers, units and durations), so it follows the locale and
  the game's unit system. The default shows the number.

  `marks` are values drawn as ticks under the track.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { getFormatters } from "../format/context.ts";
  import { useLook } from "../context/look.ts";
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
      <StepButton direction={-1} subject={label} disabled={disabled || value <= min} onPress={() => set(stepBy(value, -1, min, max, step))} />
    {/if}
    <div class="track" style:--wp-slider-fill={`${fill}%`}>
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
      {#if marks.length > 0}
        <span class="ticks" aria-hidden="true">
          {#each marks as mark (mark)}
            <span class="tick" style:--wp-tick-at={`${percent(mark, min, max)}%`}></span>
          {/each}
        </span>
      {/if}
    </div>
    {#if steppers}
      <StepButton direction={1} subject={label} disabled={disabled || value >= max} onPress={() => set(stepBy(value, 1, min, max, step))} />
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
    gap: var(--wp-space-100);
  }

  .track {
    --wp-slider-h: 6px;
    --wp-slider-thumb: 24px;
    position: relative;
    flex: 1;
    min-inline-size: 0;
  }

  .slider[data-look="ios"] .track {
    --wp-slider-h: 4px;
    --wp-slider-thumb: 28px;
  }

  /* The M3 Expressive slider has a thick track. */
  .slider[data-look="android"] .track {
    --wp-slider-h: 16px;
    --wp-slider-thumb: 4px;
  }

  .range {
    display: block;
    inline-size: 100%;
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    background: transparent;
    cursor: pointer;
    appearance: none;
    -webkit-appearance: none;
  }

  .range:focus-visible {
    outline: none;
  }

  /* Track: the part up to the thumb is the accent. */
  .range::-webkit-slider-runnable-track {
    block-size: var(--wp-slider-h);
    border-radius: var(--wp-radius-pill);
    background: linear-gradient(to right, var(--wp-accent-solid) var(--wp-slider-fill), var(--wp-sys-border-subtle) var(--wp-slider-fill));
    box-shadow: inset 0 0 0 1px var(--wp-sys-border-default);
  }

  .range:dir(rtl)::-webkit-slider-runnable-track {
    background: linear-gradient(to left, var(--wp-accent-solid) var(--wp-slider-fill), var(--wp-sys-border-subtle) var(--wp-slider-fill));
  }

  .range::-moz-range-track {
    block-size: var(--wp-slider-h);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-border-subtle);
    box-shadow: inset 0 0 0 1px var(--wp-sys-border-default);
  }

  .range::-moz-range-progress {
    block-size: var(--wp-slider-h);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-accent-solid);
  }

  .range::-webkit-slider-thumb {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    inline-size: var(--wp-slider-thumb);
    block-size: var(--wp-slider-thumb);
    margin-block-start: calc((var(--wp-slider-h) - var(--wp-slider-thumb)) / 2);
    border: 3px solid var(--wp-sys-surface-raised);
    border-radius: 50%;
    background: var(--wp-accent-solid);
    box-shadow: 0 0 0 1px var(--wp-accent-solid), var(--wp-elevation-1-shadow);
  }

  .range::-moz-range-thumb {
    box-sizing: border-box;
    inline-size: var(--wp-slider-thumb);
    block-size: var(--wp-slider-thumb);
    border: 3px solid var(--wp-sys-surface-raised);
    border-radius: 50%;
    background: var(--wp-accent-solid);
    box-shadow: 0 0 0 1px var(--wp-accent-solid);
  }

  .slider[data-look="android"] .range::-webkit-slider-thumb {
    inline-size: 6px;
    block-size: 32px;
    margin-block-start: calc((var(--wp-slider-h) - 32px) / 2);
    border-radius: var(--wp-radius-pill);
    border-width: 1px;
  }

  .slider[data-look="android"] .range::-moz-range-thumb {
    inline-size: 6px;
    block-size: 32px;
    border-radius: var(--wp-radius-pill);
    border-width: 1px;
  }

  .range:focus-visible::-webkit-slider-thumb {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .range:focus-visible::-moz-range-thumb {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
  }

  .range:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  .ticks {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 4px;
    block-size: 6px;
    pointer-events: none;
  }

  .tick {
    position: absolute;
    inset-inline-start: var(--wp-tick-at);
    inline-size: 2px;
    block-size: 6px;
    margin-inline-start: -1px;
    background: var(--wp-sys-text-tertiary);
  }
</style>
