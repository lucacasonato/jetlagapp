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
    /** Shown before the label in place of the icon (the hold ring). */
    lead?: Snippet | undefined;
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
    lead,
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
    {disabled}
    {disabledReason}
    busy={loading}
    {describedby}
    {onPress}
  >
    <span class="content">
      {#if loading}
        <span class="spinner" aria-hidden="true"></span>
      {:else if lead !== undefined}
        {@render lead()}
      {:else if icon !== undefined}
        <Icon name={icon} size="md" />
      {/if}
      <Text msg={label} role="button" tone="inherit" />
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
    position: relative;
    display: inline-grid;
    box-sizing: border-box;
    max-inline-size: 100%;
    border-radius: var(--wp-radius-button);
    transition: border-radius var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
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

  /* Shape morph while pressed (Android and iOS looks; the tokens match on web). */
  .wp-button:has(:global(.pressable:active:not(:disabled, [aria-disabled="true"]))) {
    border-radius: var(--wp-radius-button-pressed);
  }

  .wp-button[data-size="lg"] {
    --wp-button-min: var(--wp-size-target-primary);
    --wp-button-pad: var(--wp-space-500);
  }

  .wp-button[data-size="hero"] {
    --wp-button-min: var(--wp-size-target-hero);
    --wp-button-pad: var(--wp-space-600);
  }

  .content {
    display: inline-flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    min-block-size: var(--wp-button-min);
    padding-block: var(--wp-space-100);
    padding-inline: var(--wp-button-pad);
    text-align: center;
  }

  .wp-button[data-end] .content {
    flex-direction: row-reverse;
  }

  /* Variants */
  .wp-button[data-variant="primary"] {
    --wp-button-bg: var(--wp-accent-solid);
    --wp-button-fg: var(--wp-on-accent-solid);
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

  /* Disabled */
  .wp-button[data-disabled] {
    --wp-button-bg: var(--wp-sys-surface-sunken);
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
    inline-size: var(--wp-size-icon-sm);
    block-size: var(--wp-size-icon-sm);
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
