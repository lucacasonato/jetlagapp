<!--
  One choice among several you can combine (04 §5.2). A real checkbox; the
  whole row, label included, is the target. `indeterminate` is the mixed
  state of a parent whose children are partly checked, drawn as a dash.

  A box with a check everywhere, except in the iOS look inside a list
  (`inList`): there it is a check mark at the end of the row and nothing when
  off, as iOS lists do. A tick or an empty box is the state; colour only
  reinforces it.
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
    indeterminate?: boolean;
    disabled?: boolean;
    /** The checkbox is a row of a list (the iOS look drops the box). */
    inList?: boolean;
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
  }

  .row[data-list] {
    flex-direction: row-reverse;
    justify-content: space-between;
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

  .box {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 24px;
    block-size: 24px;
    border: 2px solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-xs);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-on-accent-solid);
    transition:
      background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard),
      border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .native:checked + .box,
  .native:indeterminate + .box {
    border-color: var(--wp-accent-solid);
    background: var(--wp-accent-solid);
  }

  /* The iOS list row: a bare check mark, no box. */
  .row[data-list] .box {
    border-color: transparent;
    background: transparent;
    color: var(--wp-accent);
  }

  .row[data-list] .native:checked + .box,
  .row[data-list] .native:indeterminate + .box {
    border-color: transparent;
    background: transparent;
  }

  .native:focus-visible + .box {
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

  .row[data-disabled] .box,
  .row[data-disabled] .native:checked + .box,
  .row[data-disabled] .native:indeterminate + .box {
    border-color: var(--wp-sys-border-subtle);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-disabled);
  }
</style>
