<!--
  A compact choice (04 §5.3), in three kinds:
  - `filter`: a toggle. `selected` is the container colour and, on Android and
    the web, a check as well. The check has a slot of its own, so the chip does
    not change size when selected (on Android and web the slot is always
    there). On iOS there is no check: chips are tinted capsules with no
    outline and the selected one is filled with the accent. On Android and
    the web chips have a 1 px outline (`border.outline`) and the selected one
    is filled instead. The button has `aria-pressed`.
  - `input`: something the person added, with a remove button. The remove
    button is named "Remove <chip text>".
  - `suggestion`: a quick reply or a shortcut that acts when pressed.

  The chip looks 32 px high but its hit area is 48 px (Pressable's
  `hitSlop="outset"`). Hover, press and the ripple fill the drawn chip.

  An input chip that can be pressed and removed is one surface: the chip owns
  the hover, press and focus ring, and the remove button (a small icon button
  with a 24 px round highlight and a 48 px hit area) sits inside it with its
  own highlight on top, so the two shapes never overflow or leave a seam.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { getMessagesContext } from "../context/messages.ts";
  import { getThemeContext } from "../context/theme.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import StateLayer from "../foundations/StateLayer.svelte";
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
  // Android and web filter chips keep a slot for the check, so the chip does
  // not grow when it is selected. iOS shows the selection by its fill alone.
  const slot = $derived(variant === "filter" && theme.look !== "ios");
  // Pressable and removable: the chip is the one surface for the state layer.
  const split = $derived(
    variant === "input" && onPress !== undefined && onRemove !== undefined,
  );
</script>

{#snippet face()}
  <span class="face">
    {#if slot}
      <span class="lead" data-selected={selected || undefined}>
        {#if icon !== undefined}<span class="icon"><Icon name={icon} size="sm" /></span>{/if}
        <span class="tick"><Icon name="ui.check" size="sm" /></span>
      </span>
    {:else if icon !== undefined}
      <Icon name={icon} size="sm" />
    {/if}
    <Text msg={label} role="label" tone="inherit" />
  </span>
{/snippet}

<span
  class="chip"
  data-variant={variant}
  data-selected={selected || undefined}
  data-slot={slot || undefined}
  data-plain={icon === undefined || undefined}
  data-look={theme.look}
  data-disabled={disabled || undefined}
  data-split={split || undefined}
>
  {#if split}
    <StateLayer look={theme.look} inert={disabled} exclude=".remove" />
  {/if}
  {#if interactive}
    <Pressable
      {onPress}
      {disabled}
      layer={!split}
      hitSlop="outset"
      pressed={variant === "filter" ? selected : undefined}
    >
      {@render face()}
    </Pressable>
  {:else}
    {@render face()}
  {/if}
  {#if variant === "input" && onRemove !== undefined}
    <span class="remove">
      <IconButton icon="ui.close" size="sm" label={removeLabel} onPress={onRemove} />
    </span>
  {/if}
</span>

<style>
  /* Android and web: a 1 px outline on the page colour, as Material 3 filter
     and assist chips. Selected: the accent container, no outline. */
  .chip {
    --chip-height: 2rem;
    position: relative;
    display: inline-flex;
    align-items: center;
    max-inline-size: 100%;
    border-radius: var(--wp-radius-sm);
    background: transparent;
    color: var(--wp-sys-text-primary);
    box-shadow: inset 0 0 0 var(--wp-border-outline) var(--wp-sys-border-default);
    /* A selected chip has its container: no extra overlay for the state. */
    --wp-state-selected: 0;
  }

  .chip[data-selected] {
    background: var(--wp-accent-container);
    color: var(--wp-on-accent-container);
    box-shadow: none;
  }

  /* iOS: a capsule filled with a quiet tint, no outline. Selected: the solid
     accent. */
  .chip[data-look="ios"] {
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-role-neutral-container);
    box-shadow: none;
  }

  .chip[data-look="ios"][data-selected] {
    background: var(--wp-accent-solid);
    color: var(--wp-on-accent-solid);
    --wp-state-layer-color: var(--wp-on-accent-solid);
  }

  .chip[data-disabled] {
    box-shadow: inset 0 0 0 var(--wp-border-outline) color-mix(in srgb, var(--wp-sys-border-default) 45%, transparent);
  }

  .chip[data-look="ios"][data-disabled],
  .chip[data-selected][data-disabled] {
    box-shadow: none;
    background: color-mix(in srgb, var(--wp-sys-text-disabled) 16%, transparent);
  }

  .chip[data-disabled] {
    color: var(--wp-sys-text-disabled);
  }

  /* The slot for the check, or the icon the check replaces. */
  .lead {
    display: inline-grid;
    flex: none;
    place-items: center;
  }

  .lead > * {
    grid-area: 1 / 1;
    display: inline-flex;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .lead .tick {
    opacity: 0;
  }

  .lead[data-selected] .tick {
    opacity: 1;
  }

  .lead[data-selected] .icon {
    opacity: 0;
  }

  .chip[data-slot] .face {
    padding-inline-start: var(--wp-space-200);
  }

  /* Without an icon the check slot is empty when off, so the same room goes
     on the other side and the label stays centred. */
  .chip[data-slot][data-plain] .face {
    padding-inline-end: calc(var(--wp-space-200) + var(--wp-size-icon-sm) + var(--wp-space-100));
  }

  .chip > :global(.pressable) {
    --wp-pressable-fg: currentColor;
    border-radius: inherit;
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

  /* The remove button is drawn 24 px, centred in the chip's height, so its
     round highlight sits inside the chip. Its hit area is still 48 px. */
  .remove {
    display: inline-flex;
    align-items: center;
    margin-inline: calc(var(--wp-space-100) * -1) var(--wp-space-100);
  }

  /* A split chip rings as one shape: the ring follows the chip's corners, not
     the main button's box, which ends where the remove button begins. */
  .chip[data-split] > :global(.pressable:focus-visible) {
    outline: none;
    box-shadow: none;
  }

  .chip[data-split]:has(> :global(.pressable:focus-visible)) {
    outline: 3px solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
  }

  .chip[data-split]:has(> :global(.pressable:focus-visible))::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: 0 0 0 2px var(--wp-sys-focus-halo);
    pointer-events: none;
  }
</style>
