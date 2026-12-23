<!--
  An on or off setting (04 §5.2). A real checkbox with `role="switch"`, so
  assistive technology says "on" or "off", and the whole row, label included,
  is the target. The state is also drawn without colour: a bar when on, a
  ring when off (the iOS "On/Off labels" idea), and a check in the thumb on
  Android.

  iOS: a 51 by 31 capsule with the role accent as its on colour. Android: a
  Material 3 switch with a check in the thumb. Web: the same without ripple.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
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

  const look = useLook();
  const descriptionId = $props.id();
</script>

<label class="row" data-look={look.value} data-disabled={disabled || undefined}>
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
      onchange={() => onChange?.(checked)}
    />
    <span class="track" aria-hidden="true">
      <span class="mark on"></span>
      <span class="mark off"></span>
      <span class="thumb">
        {#if look.value === "android" && checked}<ControlGlyph name="check" />{/if}
      </span>
    </span>
  </span>
</label>

<style>
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-100);
    cursor: pointer;
  }

  .text {
    display: grid;
    min-inline-size: 0;
  }

  .control {
    position: relative;
    display: inline-flex;
    flex: none;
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
    --wp-switch-w: 52px;
    --wp-switch-h: 32px;
    --wp-switch-thumb: 24px;
    --wp-switch-edge: 4px;
    position: relative;
    box-sizing: border-box;
    inline-size: var(--wp-switch-w);
    block-size: var(--wp-switch-h);
    border: 2px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-border-default);
    transition:
      background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .row[data-look="ios"] .track {
    --wp-switch-w: 51px;
    --wp-switch-h: 31px;
    --wp-switch-thumb: 27px;
    --wp-switch-edge: 2px;
  }

  .thumb {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: var(--wp-switch-edge);
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--wp-switch-thumb);
    block-size: var(--wp-switch-thumb);
    translate: 0 -50%;
    border-radius: 50%;
    background: var(--wp-sys-border-default);
    color: var(--wp-on-accent-solid);
    --wp-glyph-size: 16px;
    transition: inset-inline-start var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .row[data-look="android"] .thumb {
    inline-size: 16px;
    block-size: 16px;
  }

  .native:checked + .track {
    border-color: var(--wp-accent-solid);
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
  }

  .native:checked + .track .thumb {
    inset-inline-start: calc(100% - var(--wp-switch-thumb) - var(--wp-switch-edge));
    background: var(--wp-on-accent-solid);
    color: var(--wp-accent-solid);
  }

  .row[data-look="android"] .native:checked + .track .thumb {
    inline-size: 24px;
    block-size: 24px;
  }

  /* On is a bar, off is a ring, so the state is not only a colour. */
  .mark {
    position: absolute;
    inset-block-start: 50%;
    translate: 0 -50%;
    box-sizing: border-box;
    opacity: 0;
  }

  .mark.on {
    inset-inline-start: 10px;
    inline-size: 2px;
    block-size: 10px;
    background: currentColor;
  }

  .mark.off {
    inset-inline-end: 8px;
    inline-size: 10px;
    block-size: 10px;
    border: 2px solid currentColor;
    border-radius: 50%;
  }

  .row[data-look="android"] .mark {
    display: none;
  }

  .native:checked + .track .mark.on {
    opacity: 1;
  }

  .native:not(:checked) + .track .mark.off {
    opacity: 1;
  }

  .native:focus-visible + .track {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  .row[data-disabled] {
    cursor: not-allowed;
    color: var(--wp-sys-text-disabled);
  }

  .row[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-disabled);
  }

  .row[data-disabled] .track {
    opacity: 0.5;
  }
</style>
