<!--
  A gate for an irreversible action (04 §5.2): press and hold until the ring
  fills, then `onConfirm` runs once. Letting go early cancels.

  It is a normal button to assistive technology and the keyboard. Activating
  it without a pointer (Enter, Space, a screen reader's double tap) shows the
  two-step pair instead: Cancel and Confirm, with focus on Confirm. `mode`
  `twoStep` (the user's preference) does the same for a pointer too.

  The ring is progress, not decoration: with reduced motion it advances in
  four steps instead of smoothly.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { controlRef } from "../context/control-messages.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { type ButtonSize, type ButtonVariant, DEFAULT_HOLD_MS } from "./button.ts";
  import ButtonFace from "./ButtonFace.svelte";
  import ConfirmPair from "./ConfirmPair.svelte";
  import { createHold, type HoldState } from "./hold.ts";

  interface Props {
    label: TextContent;
    onConfirm: () => void;
    onCancel?: (() => void) | undefined;
    /** How long to hold, in milliseconds. */
    durationMs?: number;
    /** `twoStep` skips the hold. It follows the user's confirm preference. */
    mode?: "hold" | "twoStep";
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: IconName | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    fullWidth?: boolean;
    /** Text under the button. Defaults to "Hold to confirm". */
    hint?: TextContent | undefined;
    showHint?: boolean;
  }

  const {
    label,
    onConfirm,
    onCancel,
    durationMs = DEFAULT_HOLD_MS,
    mode = "hold",
    variant = "primary",
    size = "md",
    icon,
    disabled = false,
    disabledReason,
    fullWidth = false,
    hint,
    showHint = true,
  }: Props = $props();

  const hintId = $props.id();
  let element = $state<HTMLButtonElement>();
  let holdState = $state<HoldState>("idle");
  let confirming = $state(false);
  // A pointer press ends in a click. The click is not an activation.
  let pointerSeen = false;

  const hold = createHold({
    get durationMs() {
      return durationMs;
    },
    onConfirm: () => onConfirm(),
    onCancel: () => onCancel?.(),
    onChange: (state) => (holdState = state),
  });

  $effect(() => {
    const target = element;
    if (target === undefined || disabled || mode === "twoStep") return;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      pointerSeen = true;
      target.setPointerCapture(event.pointerId);
      hold.start();
    };
    const up = (): void => hold.release();
    // A long press on a touch screen would open the context menu.
    const menu = (event: Event): void => event.preventDefault();
    target.addEventListener("pointerdown", down);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
    target.addEventListener("contextmenu", menu);
    return () => {
      target.removeEventListener("pointerdown", down);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      target.removeEventListener("contextmenu", menu);
    };
  });

  function activate(): void {
    if (pointerSeen) {
      pointerSeen = false;
      return;
    }
    confirming = true;
  }

  function confirmed(): void {
    confirming = false;
    onConfirm();
  }

  function cancelled(): void {
    confirming = false;
    onCancel?.();
  }
</script>

{#snippet ring()}
  <svg class="ring" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle class="track" cx="12" cy="12" r="9" pathLength="1" />
    <circle class="progress" cx="12" cy="12" r="9" pathLength="1" />
  </svg>
{/snippet}

<div class="hold" data-full={fullWidth || undefined} style:--wp-hold-ms={durationMs}>
  {#if confirming}
    <ConfirmPair {label} {variant} {size} {fullWidth} onConfirm={confirmed} onCancel={cancelled} />
  {:else}
    <ButtonFace
      bind:element
      {label}
      {variant}
      {size}
      {icon}
      {disabled}
      {disabledReason}
      {fullWidth}
      lead={mode === "hold" ? ring : undefined}
      state={holdState}
      describedby={showHint && mode === "hold" ? hintId : undefined}
      onPress={activate}
    />
    {#if showHint && mode === "hold"}
      <Text
        id={hintId}
        msg={hint ?? controlRef("holdToConfirm")}
        role="caption"
        tone="secondary"
      />
    {/if}
  {/if}
</div>

<style>
  .hold {
    display: inline-grid;
    justify-items: start;
    gap: var(--wp-space-100);
    max-inline-size: 100%;
  }

  .hold[data-full] {
    display: grid;
    justify-items: stretch;
  }

  .hold :global(.wp-button) {
    -webkit-touch-callout: none;
    user-select: none;
  }

  .ring {
    flex: none;
    inline-size: var(--wp-size-icon-md);
    block-size: var(--wp-size-icon-md);
    transform: rotate(-90deg);
  }

  .ring circle {
    fill: none;
    stroke: currentColor;
    stroke-width: 3;
    stroke-linecap: round;
  }

  .track {
    opacity: 0.35;
  }

  .progress {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
  }

  :global([data-state="holding"]) .progress {
    animation: fill calc(var(--wp-hold-ms) * 1ms) linear forwards;
  }

  :global([data-state="confirmed"]) .progress {
    stroke-dashoffset: 0;
  }

  @keyframes fill {
    to {
      stroke-dashoffset: 0;
    }
  }

  /* Reduced motion: the ring advances in four steps. */
  :global([data-motion="reduced"]) :global([data-state="holding"]) .progress {
    animation-timing-function: steps(4, end);
  }

  @media (prefers-reduced-motion: reduce) {
    :global([data-motion="system"]) :global([data-state="holding"]) .progress {
      animation-timing-function: steps(4, end);
    }
  }
</style>
