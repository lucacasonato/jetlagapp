<!--
  One choice among several you can combine (04 §5.2). A real checkbox; the
  whole row, label included, is the target. `indeterminate` is the mixed
  state of a parent whose children are partly checked, drawn as a dash.

  Android and web: a box with a check, with a halo (the state layer) around it
  on hover and press, and on Android a ripple. iOS: a round check (an empty
  circle when off, a filled circle with a check when on); inside a list
  (`inList`) it is a bare check mark at the end of the row and nothing when
  off, as iOS lists do. A tick or an empty box is the state; colour only
  reinforces it.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";

  interface Props {
    label: TextContent;
    description?: TextContent | undefined;
    checked?: boolean;
    indeterminate?: boolean;
    disabled?: boolean;
    /** The checkbox is a row of a list (the iOS look drops the box). */
    inList?: boolean;
    /** The parent row draws hover and press, so the box has no halo. */
    rowFeedback?: boolean;
    name?: string | undefined;
    value?: string | undefined;
    onChange?: ((checked: boolean) => void) | undefined;
    element?: HTMLInputElement | undefined;
  }

  let {
    label,
    description,
    checked = $bindable(false),
    indeterminate = $bindable(false),
    disabled = false,
    inList = false,
    rowFeedback = false,
    name,
    value,
    onChange,
    element = $bindable(),
  }: Props = $props();

  const look = useLook();
  const descriptionId = $props.id();
  const rowStyle = $derived(look.value === "ios" && inList);

  $effect(() => {
    if (element !== undefined) element.indeterminate = indeterminate;
  });
</script>

<label
  class="row"
  data-look={look.value}
  data-list={rowStyle || undefined}
  data-disabled={disabled || undefined}
>
  <span class="control">
    <StateLayer look={look.value} inert={disabled || rowFeedback || look.value === "ios"} />
    <input
      bind:this={element}
      bind:checked
      class="native"
      type="checkbox"
      {name}
      {value}
      {disabled}
      aria-describedby={description === undefined ? undefined : descriptionId}
      onchange={() => {
        indeterminate = false;
        onChange?.(checked);
      }}
    />
    <span class="box" aria-hidden="true">
      {#if indeterminate}
        <ControlGlyph name="minus" />
      {:else if checked}
        <ControlGlyph name="check" />
      {/if}
    </span>
  </span>
  <span class="text">
    <Text msg={label} />
    {#if description !== undefined}
      <Text id={descriptionId} msg={description} role="footnote" tone="secondary" />
    {/if}
  </span>
</label>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-100);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .row[data-list] {
    flex-direction: row-reverse;
    justify-content: space-between;
  }

  .text {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-inline-size: 0;
    overflow-wrap: break-word;
  }

  /* A 24 px slot in the layout. The control is a 40 px circle centred on it,
     the host of the halo and the ripple; it reaches 8 px outside the slot,
     so the box lines up with the edge of the content. */
  .control {
    position: relative;
    display: inline-grid;
    flex: none;
    place-items: center;
    inline-size: 40px;
    block-size: 40px;
    margin: -8px;
    border-radius: 50%;
    --wp-state-layer-color: var(--wp-sys-text-secondary);
  }

  .control:has(.native:checked),
  .control:has(.native:indeterminate) {
    --wp-state-layer-color: var(--wp-accent-solid);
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

  .box {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 20px;
    block-size: 20px;
    border: 2px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-xs);
    background: transparent;
    color: var(--wp-on-accent-solid);
    --wp-glyph-size: 14px;
    pointer-events: none;
    transition:
      background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .row[data-look="android"] .box {
    inline-size: 18px;
    block-size: 18px;
    border-radius: 2px;
    --wp-glyph-size: 14px;
  }

  .row[data-look="web"] .box {
    border-radius: var(--wp-radius-xs);
  }

  .native:checked ~ .box,
  .native:indeterminate ~ .box {
    border-color: var(--wp-accent-solid);
    background: var(--wp-accent-solid);
  }

  /* The halo of the state layer is a circle 40 px wide (36 px on the web). */
  .row[data-look="web"] .control {
    inline-size: 36px;
    block-size: 36px;
    margin: -6px;
  }

  /* iOS: a round check. Empty circle off, filled circle with a check on. */
  .row[data-look="ios"] .box {
    inline-size: 24px;
    block-size: 24px;
    border: 1.5px solid color-mix(in srgb, var(--wp-sys-border-default) 70%, transparent);
    border-radius: 50%;
    --wp-glyph-size: 15px;
  }

  .row[data-look="ios"] .control {
    inline-size: 24px;
    block-size: 24px;
    margin: 0;
  }

  /* The iOS list row: a bare check mark, no circle. */
  .row[data-list] .box,
  .row[data-list] .native:checked ~ .box,
  .row[data-list] .native:indeterminate ~ .box {
    border-color: transparent;
    background: transparent;
    color: var(--wp-accent);
    --wp-glyph-size: 20px;
  }

  .native:focus-visible ~ .box {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-focus-offset);
    box-shadow: 0 0 0 calc(var(--wp-focus-offset) + var(--wp-focus-halo-width)) var(--wp-sys-focus-halo);
  }

  /* Disabled reads as dimmed, not as gone: the disabled text token is too
     faint on dark surfaces, so the secondary colour is dimmed instead. */
  .row[data-disabled] {
    cursor: not-allowed;
    opacity: 0.6;
  }

  .row[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-secondary);
  }

  .row[data-disabled] .box,
  .row[data-disabled] .native:checked ~ .box,
  .row[data-disabled] .native:indeterminate ~ .box {
    border-color: var(--wp-sys-text-secondary);
    background: transparent;
    color: var(--wp-sys-text-secondary);
  }

  .row[data-disabled] .native:checked ~ .box,
  .row[data-disabled] .native:indeterminate ~ .box {
    background: var(--wp-sys-text-secondary);
    color: var(--wp-sys-surface-raised);
  }

  .row[data-disabled][data-list] .native:checked ~ .box,
  .row[data-disabled][data-list] .native:indeterminate ~ .box {
    background: transparent;
    border-color: transparent;
    color: var(--wp-sys-text-secondary);
  }
</style>