<!--
  Two to five exclusive options shown together: S, M, L; metric or imperial;
  map or feed (04 §5.2). A radio group: the arrow keys move and select, and
  assistive technology reads "n of m". `label` names the group. It is not
  drawn.

  iOS: a sunken track with a raised pill on the selected segment. Android and
  web: outlined segmented buttons; the selected one is filled and, on
  Android, has a check. The selected segment is also bold, so it is not
  colour alone.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import ControlGlyph from "./ControlGlyph.svelte";
  import type { ChoiceOption } from "./types.ts";

  interface Props {
    label: TextContent;
    options: readonly ChoiceOption[];
    value?: string | undefined;
    size?: "md" | "sm";
    disabled?: boolean;
    onChange?: ((value: string) => void) | undefined;
  }

  let {
    label,
    options,
    value = $bindable(),
    size = "md",
    disabled = false,
    onChange,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const name = $props.id();
</script>

<div
  class="segmented"
  role="radiogroup"
  aria-label={messages.resolve(label)}
  data-look={look.value}
  data-size={size}
  data-disabled={disabled || undefined}
>
  {#each options as option (option.value)}
    <label class="segment" data-disabled={option.disabled || undefined}>
      <input
        class="native"
        type="radio"
        {name}
        value={option.value}
        checked={value === option.value}
        disabled={disabled || option.disabled}
        onchange={() => {
          value = option.value;
          onChange?.(option.value);
        }}
      />
      <span class="face">
        {#if look.value === "android" && value === option.value}
          <ControlGlyph name="check" />
        {:else if option.icon !== undefined}
          <Icon name={option.icon} size="sm" />
        {/if}
        <Text msg={option.label} role={size === "sm" ? "footnote" : "callout"} tone="inherit" />
      </span>
    </label>
  {/each}
</div>

<style>
  .segmented {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    box-sizing: border-box;
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
    border-radius: var(--wp-radius-pill);
    background: transparent;
    overflow: hidden;
  }

  .segment {
    position: relative;
    display: flex;
    min-inline-size: 0;
    cursor: pointer;
  }

  .segment + .segment {
    border-inline-start: var(--wp-border-frame-chip) solid var(--wp-sys-border-default);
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

  .face {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: var(--wp-size-target-min);
    padding: var(--wp-space-100) var(--wp-space-300);
    color: var(--wp-sys-text-primary);
    text-align: center;
    transition: background-color var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  /* A long word wraps inside its segment instead of being cut off. */
  .face :global(.text) {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .segmented[data-size="sm"] .face {
    padding-inline: var(--wp-space-200);
  }

  .native:checked + .face {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    font-weight: 700;
  }

  @media (hover: hover) {
    .native:not(:checked, :disabled) + .face:hover {
      background: var(--wp-sys-surface-sunken);
    }
  }

  .native:focus-visible + .face {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(-1 * var(--wp-focus-width));
  }

  /* iOS: a track, and a raised pill for the selected segment. */
  .segmented[data-look="ios"] {
    padding: 2px;
    border-color: transparent;
    background: var(--wp-sys-surface-sunken);
  }

  .segmented[data-look="ios"] .segment + .segment {
    border-inline-start: 0;
  }

  .segmented[data-look="ios"] .face {
    border-radius: var(--wp-radius-pill);
  }

  .segmented[data-look="ios"] .native:checked + .face {
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-1-shadow), inset 0 0 0 1px var(--wp-sys-border-default);
  }

  /* Android: a Material outlined segmented button, a little less round. */
  .segmented[data-look="android"] {
    border-radius: var(--wp-radius-xl);
  }

  .segmented[data-disabled],
  .segment[data-disabled] {
    cursor: not-allowed;
  }

  .segmented[data-disabled] .face,
  .segment[data-disabled] .face {
    color: var(--wp-sys-text-disabled);
  }
</style>
