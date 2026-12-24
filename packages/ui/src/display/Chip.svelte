<!--
  A compact choice (04 §5.3), in three kinds:
  - `filter`: a toggle. `selected` shows a check as well as the colour, and
    the button has `aria-pressed`.
  - `input`: something the person added, with a remove button. The remove
    button is named "Remove <chip text>".
  - `suggestion`: a quick reply or a shortcut that acts when pressed.

  The chip looks 32 px high but its hit area is 48 px, as Pressable's is.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import type { TextContent } from "../msg.ts";

  interface Props {
    label: TextContent;
    variant?: "filter" | "input" | "suggestion";
    selected?: boolean;
    icon?: IconName | undefined;
    disabled?: boolean;
    onPress?: (() => void) | undefined;
    /** Input chips: shows the remove button. */
    onRemove?: (() => void) | undefined;
  }

  const {
    label,
    variant = "filter",
    selected = false,
    icon,
    disabled = false,
    onPress,
    onRemove,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();

  const removeLabel = $derived({
    key: "a11y.chip.remove",
    params: { name: messages.resolve(label) },
  });
  const interactive = $derived(variant !== "input" || onPress !== undefined);
  const leading = $derived(
    variant === "filter" && selected ? "ui.check" as const : icon,
  );
</script>

{#snippet face()}
  <span class="face">
    {#if leading !== undefined}<Icon name={leading} size="sm" />{/if}
    <Text msg={label} role="label" tone="inherit" />
  </span>
{/snippet}

<span
  class="chip"
  data-variant={variant}
  data-selected={selected || undefined}
  data-look={theme.look}
  data-disabled={disabled || undefined}
>
  {#if interactive}
    <Pressable
      {onPress}
      {disabled}
      pressed={variant === "filter" ? selected : undefined}
    >
      {@render face()}
    </Pressable>
  {:else}
    {@render face()}
  {/if}
  {#if variant === "input" && onRemove !== undefined}
    <span class="remove">
      <IconButton icon="ui.close" label={removeLabel} onPress={onRemove} />
    </span>
  {/if}
</span>

<style>
  .chip {
    --chip-height: 2rem;
    display: inline-flex;
    align-items: center;
    max-inline-size: 100%;
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-sys-border-default);
    /* The hit area is 48 px, the chip is not. */
    margin-block: min(0px, calc((var(--chip-height) - var(--wp-size-target-min)) / 2));
  }

  .chip[data-look="ios"] {
    border-radius: var(--wp-radius-pill);
  }

  .chip[data-selected] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-accent);
  }

  .chip[data-disabled] {
    color: var(--wp-sys-text-disabled);
  }

  .chip > :global(.pressable) {
    --wp-pressable-fg: currentColor;
    border-radius: inherit;
  }

  /* The state layer and the ring belong to the visible chip, not the hit area. */
  .chip > :global(.pressable::after) {
    display: none;
  }

  .chip > :global(.pressable:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  :global(.pressable:focus-visible) .face {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: var(--wp-space-050);
  }

  :global(.pressable:active) .face {
    background: color-mix(in srgb, currentColor 12%, transparent);
  }

  @media (hover: hover) {
    :global(.pressable:hover) .face {
      background: color-mix(in srgb, currentColor 8%, transparent);
    }
  }

  .face {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
    box-sizing: border-box;
    min-block-size: var(--chip-height);
    padding-inline: var(--wp-space-300);
    border-radius: inherit;
  }

  .chip[data-variant="input"] .face {
    padding-inline-end: var(--wp-space-100);
  }

  /* The button has a 48 px target; the chip keeps its height around it. */
  .remove {
    display: inline-flex;
    margin-block: min(0px, calc((var(--chip-height) - var(--wp-size-target-min)) / 2));
    margin-inline: calc(var(--wp-space-100) * -1) calc(var(--wp-space-100) * -1);
  }
</style>
