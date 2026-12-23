<!--
  One choice out of a few (04 §5.2). Real radio buttons in a fieldset with
  the group label as its legend, so the arrow keys move through the options
  and assistive technology reads "n of m". The whole row is the target.

  iOS: checkmark rows with no circle, as in a settings list. Android and web:
  Material radios.
-->
<script lang="ts">
  import { useLook } from "../context/look.ts";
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
</script>

<fieldset class="group" data-look={look.value} {disabled}>
  <legend class="legend"><Text msg={label} role="label" tone="secondary" /></legend>
  {#each options as option (option.value)}
    <label class="row" data-disabled={option.disabled || disabled || undefined}>
      <span class="control">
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
        <Text msg={option.label} />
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
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding-block: var(--wp-space-100);
    cursor: pointer;
  }

  /* iOS: the check mark sits at the end of the row. */
  .group[data-look="ios"] .row {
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

  .mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    inline-size: 24px;
    block-size: 24px;
    border: 2px solid var(--wp-sys-border-default);
    border-radius: 50%;
    color: var(--wp-accent);
    transition: border-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .mark::after {
    content: "";
    inline-size: 12px;
    block-size: 12px;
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

  .group[data-look="ios"] .mark {
    border-color: transparent;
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

  .row[data-disabled] {
    cursor: not-allowed;
  }

  .row[data-disabled] .text :global(.text) {
    color: var(--wp-sys-text-disabled);
  }

  .row[data-disabled] .mark {
    border-color: var(--wp-sys-border-subtle);
  }
</style>
