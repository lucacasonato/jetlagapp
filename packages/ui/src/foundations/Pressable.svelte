<!--
  The base for everything that can be pressed (04 §5.1): press, hover, focus
  and disabled states, a hit area of at least 48 px, and the look's own press
  feedback (iOS fades, Android ripples, web tints). It draws no background of
  its own: buttons, list rows and chips build on it.

  Name it with `label` when its content has no text of its own (an icon).
  A parent can set `--wp-pressable-bg` and `--wp-pressable-fg` to colour it.
  A disabled control that has a `disabledReason` stays focusable, so the
  reason can be reached, and presses do nothing.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";

  interface Props {
    onPress?: (() => void) | undefined;
    /** Accessible name. Needed when the content has no text. */
    label?: TextContent | undefined;
    disabled?: boolean;
    /** Why it is disabled. Announced with the control. */
    disabledReason?: TextContent | undefined;
    /** Waiting on a result: announced as busy, and presses do nothing. */
    busy?: boolean;
    /** Makes it a toggle button. */
    pressed?: boolean | undefined;
    /** `auto` extends the hit area to the minimum target size. */
    hitSlop?: "auto" | "none";
    radius?: "none" | "sm" | "md" | "lg" | "pill" | "inherit";
    /** Description element ids for assistive technology. */
    describedby?: string | undefined;
    element?: HTMLButtonElement | undefined;
    children: Snippet;
  }

  let {
    onPress,
    label,
    disabled = false,
    disabledReason,
    busy = false,
    pressed,
    hitSlop = "auto",
    radius = "inherit",
    describedby,
    element = $bindable(),
    children,
  }: Props = $props();

  const messages = getMessagesContext();

  const reason = $derived(
    disabled && disabledReason !== undefined
      ? messages.resolve(disabledReason)
      : undefined,
  );
  // With a reason the control stays focusable and says it is disabled.
  const nativeDisabled = $derived(disabled && reason === undefined);
  const inert = $derived(disabled || busy);
  const reasonId = $props.id();
  const describedBy = $derived(
    [describedby, reason === undefined ? undefined : reasonId]
      .filter((id) => id !== undefined)
      .join(" ") || undefined,
  );

  function press(): void {
    if (!inert) onPress?.();
  }
</script>

<button
  bind:this={element}
  type="button"
  class="pressable"
  data-hit-slop={hitSlop}
  data-radius={radius}
  disabled={nativeDisabled}
  aria-disabled={reason === undefined ? undefined : true}
  aria-busy={busy || undefined}
  aria-pressed={pressed}
  aria-label={label === undefined ? undefined : messages.resolve(label)}
  aria-describedby={describedBy}
  onclick={press}
>
  {@render children()}
  {#if busy}
    <VisuallyHidden>{messages.ui.loading}</VisuallyHidden>
  {/if}
  {#if reason !== undefined}
    <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
  {/if}
</button>

<style>
  .pressable {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-inline-size: var(--wp-size-target-min);
    min-block-size: var(--wp-size-target-min);
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: var(--wp-pressable-bg, transparent);
    color: var(--wp-pressable-fg, inherit);
    font: inherit;
    text-align: center;
    cursor: pointer;
    isolation: isolate;
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
    user-select: none;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  .pressable[data-radius="sm"] {
    border-radius: var(--wp-radius-sm);
  }

  .pressable[data-radius="md"] {
    border-radius: var(--wp-radius-md);
  }

  .pressable[data-radius="lg"] {
    border-radius: var(--wp-radius-lg);
  }

  .pressable[data-radius="pill"] {
    border-radius: var(--wp-radius-pill);
  }

  .pressable[data-radius="inherit"] {
    border-radius: inherit;
  }

  /* The state layer: hover and press tint (web), ripple (Android). */
  .pressable::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: currentColor;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  /* Reaches the minimum target size when the control is smaller. */
  .pressable[data-hit-slop="auto"]::before {
    content: "";
    position: absolute;
    inset-block: min(0px, calc((100% - var(--wp-size-target-min)) / 2));
    inset-inline: min(0px, calc((100% - var(--wp-size-target-min)) / 2));
  }

  .pressable:focus-visible {
    outline: 3px solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--wp-sys-focus-halo);
  }

  .pressable:disabled,
  .pressable[aria-disabled="true"] {
    color: var(--wp-sys-text-disabled);
    cursor: not-allowed;
  }

  .pressable[aria-busy="true"] {
    cursor: progress;
    opacity: 0.7;
  }

  /* A toggle that is on keeps its state layer. */
  .pressable[aria-pressed="true"]::after {
    opacity: 0.16;
  }

  @media (hover: hover) {
    .pressable:hover:not(:disabled, [aria-disabled="true"])::after {
      opacity: 0.08;
    }
  }

  .pressable:active:not(:disabled, [aria-disabled="true"])::after {
    opacity: 0.12;
  }

  /* iOS: the whole control fades while pressed, with no state layer. */
  :global([data-look="ios"]) .pressable:not([aria-pressed="true"])::after {
    display: none;
  }

  :global([data-look="ios"]) .pressable:active:not(:disabled, [aria-disabled="true"]) {
    opacity: 0.55;
    transition-duration: 0ms;
  }

  /* Android: a ripple grows from the centre while pressed. */
  :global([data-look="android"]) .pressable::after {
    background: radial-gradient(circle at center, color-mix(in srgb, currentColor 12%, transparent) 0 70%, transparent 71%) center / 0 0 no-repeat;
    opacity: 1;
    transition: background-size var(--wp-motion-duration-slow) var(--wp-motion-easing-out);
  }

  :global([data-look="android"]) .pressable:hover:not(:disabled, [aria-disabled="true"])::after {
    opacity: 1;
  }

  :global([data-look="android"]) .pressable:active:not(:disabled, [aria-disabled="true"])::after {
    background-size: 300% 300%;
  }

  :global([data-look="android"]) .pressable[aria-pressed="true"]::after {
    background-size: 300% 300%;
  }

  @media (forced-colors: active) {
    .pressable:focus-visible {
      outline-color: Highlight;
    }
  }
</style>
