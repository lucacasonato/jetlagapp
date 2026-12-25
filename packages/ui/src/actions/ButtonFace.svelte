<!--
  The look of a button, with no confirmation logic (04 §5.2, §3.3). Button,
  HoldToConfirm and the two-step pair are built on it. Use Button, not this.

  Press feedback, focus and the disabled-with-reason pattern come from
  Pressable. The variants map per look: primary is filled everywhere;
  secondary is tinted (iOS), tonal (Android) or outlined (web); tertiary is a
  plain text button; destructive is a filled red; ghost is neutral text.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { IconName } from "@jetlag/tokens";
  import { useLook } from "../context/look.ts";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import type { ButtonSize, ButtonVariant } from "./button.ts";

  interface Props {
    label: TextContent;
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: IconName | undefined;
    iconPosition?: "start" | "end";
    loading?: boolean;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    fullWidth?: boolean;
    onPress?: (() => void) | undefined;
    describedby?: string | undefined;
    /** Drawn in the button's shape behind the label (the hold fill). */
    progress?: Snippet | undefined;
    /** Written to `data-state`, for styling and tests. */
    state?: string | undefined;
    element?: HTMLButtonElement | undefined;
  }

  let {
    label,
    variant = "primary",
    size = "md",
    icon,
    iconPosition = "start",
    loading = false,
    disabled = false,
    disabledReason,
    fullWidth = false,
    onPress,
    describedby,
    progress,
    state,
    element = $bindable(),
  }: Props = $props();

  const look = useLook();
</script>

<span
  class="wp-button"
  data-look={look.value}
  data-variant={variant}
  data-size={size}
  data-state={state}
  data-disabled={disabled || undefined}
  data-full={fullWidth || undefined}
  data-end={iconPosition === "end" || undefined}
>
  <Pressable
    bind:element
    radius="inherit"
    morph
    {disabled}
    {disabledReason}
    busy={loading}
    {describedby}
    {onPress}
  >
    {#if progress !== undefined}
      <span class="progress" aria-hidden="true">{@render progress()}</span>
    {/if}
    <!-- Busy never changes the size: the spinner takes the icon's slot, or,
         without an icon, sits over the label, which turns transparent (it
         stays the accessible name). -->
    <span class="content" data-busy={loading || undefined} data-icon={icon !== undefined || undefined}>
      {#if icon !== undefined}
        <span class="slot" aria-hidden="true">
          {#if loading}
            <span class="spinner"></span>
          {:else}
            <Icon name={icon} size="md" />
          {/if}
        </span>
      {/if}
      <Text msg={label} role="button" tone="inherit" />
      {#if loading && icon === undefined}
        <span class="over" aria-hidden="true"><span class="spinner"></span></span>
      {/if}
    </span>
  </Pressable>
</span>

<style>
  .wp-button {
    --wp-button-bg: transparent;
    --wp-button-fg: var(--wp-accent);
    --wp-button-edge: transparent;
    --wp-button-min: var(--wp-size-target-min);
    --wp-button-pad: var(--wp-space-400);
    --wp-pressable-bg: var(--wp-button-bg);
    --wp-pressable-fg: var(--wp-button-fg);
    /* The state layer goes under the label (Pressable isolates). */
    --wp-state-layer-z: -1;
    position: relative;
    display: inline-grid;
    /* The column may shrink below the label, so a long label ellipsises
       instead of pushing the button out of its container. */
    grid-template-columns: minmax(0, 1fr);
    box-sizing: border-box;
    max-inline-size: 100%;
    border-radius: var(--wp-radius-button);
  }

  .wp-button[data-full] {
    display: grid;
  }

  /* The edge of an outlined button is drawn over the content, so every
     variant has the same size. */
  .wp-button::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 var(--wp-border-frame-chip) var(--wp-button-edge);
    pointer-events: none;
  }

  .wp-button[data-size="lg"] {
    --wp-button-min: var(--wp-size-target-primary);
    --wp-button-pad: var(--wp-space-500);
  }

  .wp-button[data-size="hero"] {
    --wp-button-min: var(--wp-size-target-hero);
    --wp-button-pad: var(--wp-space-600);
  }

  /* A fill that takes the button's shape and stays behind the label. */
  .progress {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
  }

  /* One line, as M3 and HIG buttons are. The layout gives a button the room
     its label needs; if it still runs out, the label ends in an ellipsis. The
     full label stays in the DOM, so it is still the accessible name. */
  .content {
    display: inline-flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-inline-size: 0;
    max-inline-size: 100%;
    white-space: nowrap;
    min-block-size: var(--wp-button-min);
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-button-pad);
    text-align: center;
  }

  .content > :global(.text) {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .slot {
    display: inline-grid;
    place-items: center;
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
  }

  .content[data-busy]:not([data-icon]) > :global(.text) {
    opacity: 0;
  }

  /* Over the label, in the Pressable's box (it is positioned). */
  .over {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
  }

  .content > :global(*) {
    flex: none;
  }

  .content > :global(.text) {
    flex: 0 1 auto;
  }

  /* Busy keeps the button's own colours: the spinner says it is working. A
     faded fill would read as disabled. */
  .wp-button :global(.pressable[aria-busy="true"]) {
    opacity: 1;
  }

  .wp-button[data-end] .content {
    flex-direction: row-reverse;
  }

  /* Variants */
  .wp-button[data-variant="primary"] {
    --wp-button-bg: var(--wp-accent-solid);
    --wp-button-fg: var(--wp-on-accent-solid);
  }

  /* A filled button on the web darkens on hover and press: the overlay is
     black, not the (light) text colour, which would lighten it. */
  .wp-button[data-look="web"][data-variant="primary"],
  .wp-button[data-look="web"][data-variant="destructive"] {
    --wp-state-layer-color: var(--wp-ref-black);
    --wp-state-hover: 0.16;
    --wp-state-press: 0.26;
  }

  /* iOS tinted, Android tonal. */
  .wp-button[data-variant="secondary"] {
    --wp-button-bg: var(--wp-accent-container);
    --wp-button-fg: var(--wp-on-accent-container);
  }

  /* Web outlined. */
  .wp-button[data-look="web"][data-variant="secondary"] {
    --wp-button-bg: transparent;
    --wp-button-fg: var(--wp-accent);
    --wp-button-edge: var(--wp-accent);
  }

  .wp-button[data-variant="tertiary"] {
    --wp-button-fg: var(--wp-accent);
  }

  .wp-button[data-variant="ghost"] {
    --wp-button-fg: var(--wp-sys-text-primary);
  }

  /* There is no danger on-solid token yet: the urgent pair is the red that
     passes contrast with white text in every theme. */
  .wp-button[data-variant="destructive"] {
    --wp-button-bg: var(--wp-sys-status-pending-urgent-solid);
    --wp-button-fg: var(--wp-sys-status-pending-urgent-on-solid);
  }

  /* Disabled: a faint wash of the text colour, so it reads as a quiet
     container on any surface (a sunken fill is a hole in the dark theme). */
  .wp-button[data-disabled] {
    --wp-button-bg: color-mix(in srgb, var(--wp-sys-text-primary) 10%, transparent);
    --wp-button-edge: transparent;
  }

  .wp-button[data-disabled][data-variant="tertiary"],
  .wp-button[data-disabled][data-variant="ghost"] {
    --wp-button-bg: transparent;
  }

  .wp-button[data-look="web"][data-disabled][data-variant="secondary"] {
    --wp-button-bg: transparent;
    --wp-button-edge: var(--wp-sys-border-subtle);
  }

  .spinner {
    flex: none;
    box-sizing: border-box;
    inline-size: calc(var(--wp-size-icon-md) - 4px);
    block-size: calc(var(--wp-size-icon-md) - 4px);
    border: 2px solid currentColor;
    border-inline-end-color: transparent;
    border-radius: 50%;
    animation: spin calc(var(--wp-motion-duration-deliberate) * 2) linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (forced-colors: active) {
    .wp-button::after {
      box-shadow: inset 0 0 0 var(--wp-border-frame-chip) ButtonText;
    }
  }
</style>
