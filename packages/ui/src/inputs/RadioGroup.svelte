<!--
  One choice out of a few (04 §5.2). Real radio buttons in a fieldset with
  the group label as its legend, so the arrow keys move through the options
  and assistive technology reads "n of m". The whole row is the target.

  iOS: checkmark rows with no circle in an inset grouped list, as a picker
  in a settings form; a press highlights the row. Android and web: radios with a halo (the state layer)
  around them on hover and press, and on Android a ripple.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
  import StateLayer from "../foundations/StateLayer.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { ChoiceOption } from "./types.ts";

  interface Props {
    label: TextContent;
    options: readonly ChoiceOption[];
    value?: string | undefined;
    disabled?: boolean;
    onChange?: ((value: string) => void) | undefined;
  }

  let {
    label,
    options,
    value = $bindable(),
    disabled = false,
    onChange,
  }: Props = $props();

  const look = useLook();
  const name = $props.id();

  const isOff = (option: ChoiceOption): boolean => option.disabled === true || disabled;
</script>

<fieldset class="group" data-look={look.value} {disabled}>
  <legend class="legend"><Text msg={label} role="label" tone="secondary" /></legend>
  {#each options as option (option.value)}
    <label class="row" data-disabled={isOff(option) || undefined}>
      {#if look.value === "ios"}
        <StateLayer look="ios" inert={isOff(option)} ios="highlight" />
      {/if}
      <span class="control">
        {#if look.value !== "ios"}
          <StateLayer look={look.value} inert={isOff(option)} />
        {/if}
        <input
          class="native"
          type="radio"
          {name}
          value={option.value}
          checked={value === option.value}
          disabled={option.disabled}
          aria-describedby={option.description === undefined ? undefined : `${name}-${option.value}`}
          onchange={() => {
            value = option.value;
            onChange?.(option.value);
          }}
        />
        <span class="mark" aria-hidden="true">
          {#if look.value === "ios"}
            <ControlGlyph name="check" />
          {/if}
        </span>
      </span>
      <span class="text">
        <span class="line">
          <Text msg={option.label} />
          {#if option.trailing !== undefined}
            <span class="trailing"><Text msg={option.trailing} role="callout" tone="secondary" numeric /></span>
          {/if}
        </span>
        {#if option.description !== undefined}
          <Text id={`${name}-${option.value}`} msg={option.description} role="footnote" tone="secondary" />
        {/if}
      </span>
    </label>
  {/each}
</fieldset>

<style>
  .group {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }

  .legend {
    padding: 0;
    margin-block-end: var(--wp-space-100);
  }

  .row {
    position: relative;
    display: flex;
    min-inline-size: 0;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-100);
    border-radius: var(--wp-radius-sm);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  /* iOS: an inset grouped list, as a picker in a settings form. The legend is
     the section header, the check mark sits at the end of the row and a
     hairline separates the rows from the text start to the end. */
  .group[data-look="ios"] .legend {
    padding-inline: var(--wp-space-400);
    margin-block-end: var(--wp-space-200);
  }

  .group[data-look="ios"] .row {
    flex-direction: row-reverse;
    justify-content: space-between;
    gap: var(--wp-space-200);
    min-block-size: 44px;
    padding-block: var(--wp-space-200);
    padding-inline: var(--wp-space-400);
    border-radius: 0;
    background: var(--wp-sys-surface-raised);
  }

  .group[data-look="ios"] .legend + .row {
    border-start-start-radius: var(--wp-radius-lg);
    border-start-end-radius: var(--wp-radius-lg);
  }

  .group[data-look="ios"] .row:last-child {
    border-end-start-radius: var(--wp-radius-lg);
    border-end-end-radius: var(--wp-radius-lg);
  }

  .group[data-look="ios"] .row + .row::before {
    content: "";
    position: absolute;
    inset-block-start: 0;
    inset-inline: var(--wp-space-400) 0;
    block-size: var(--wp-border-outline);
    background: color-mix(in srgb, var(--wp-sys-border-default) 30%, transparent);
  }

  .line {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--wp-space-300);
    min-inline-size: 0;
  }

  .trailing {
    flex: none;
  }

  .text {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 1;
    min-inline-size: 0;
    overflow-wrap: break-word;
  }

  /* A 24 px slot in the layout. The control is a 40 px circle (36 px on the
     web) centred on it: the host of the halo and the ripple. */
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

  .control:has(.native:checked) {
    --wp-state-layer-color: var(--wp-accent-solid);
  }

  .group[data-look="web"] .control {
    inline-size: 36px;
    block-size: 36px;
    margin: -6px;
  }

  .group[data-look="ios"] .control {
    inline-size: 24px;
    block-size: 24px;
    margin: 0;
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

  .mark {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 20px;
    block-size: 20px;
    border: 2px solid var(--wp-sys-border-default);
    border-radius: 50%;
    color: var(--wp-accent);
    pointer-events: none;
    transition: border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .mark::after {
    content: "";
    inline-size: 10px;
    block-size: 10px;
    border-radius: 50%;
    background: var(--wp-accent-solid);
    transform: scale(0);
    transition: transform var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .native:checked + .mark {
    border-color: var(--wp-accent-solid);
  }

  .native:checked + .mark::after {
    transform: scale(1);
  }

  .group[data-look="android"] .mark {
    inline-size: 20px;
    block-size: 20px;
  }

  .group[data-look="ios"] .mark {
    inline-size: 24px;
    block-size: 24px;
    border-color: transparent;
    --wp-glyph-size: 20px;
  }

  .group[data-look="ios"] .mark::after {
    display: none;
  }

  .group[data-look="ios"] .native:not(:checked) + .mark :global(.glyph) {
    visibility: hidden;
  }

  .native:focus-visible + .mark {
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

  .row[data-disabled] .mark,
  .row[data-disabled] .native:checked + .mark {
    border-color: var(--wp-sys-text-secondary);
    color: var(--wp-sys-text-secondary);
  }

  .row[data-disabled] .mark::after {
    background: var(--wp-sys-text-secondary);
  }

  .group[data-look="ios"] .row[data-disabled] .mark {
    border-color: transparent;
  }
</style>