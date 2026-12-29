<!--
  A gate for an irreversible action (04 §5.2). On the web it is a hold: press
  and hold until the button has filled, then `onConfirm` runs once, and letting
  go early cancels. On iOS and Android it is a swipe-to-confirm slider
  (SwipeToConfirm), which is what a phone user expects and does not fight the
  system's long-press menu. `gesture` overrides the look's choice.

  There is no second button to tap instead. The control is one button with
  the action as its name and the hint (what confirming does) as its
  description. The keyboard holds too: Space or Enter, held on the focused
  control, fills it (or moves the slider's thumb) and confirms at the end;
  letting go early cancels. A screen reader's activation (VoiceOver,
  TalkBack: a click with no pointer or key before it) confirms, after the
  name and the consequence were read. `mode` `twoStep` (the user's own
  preference) is the one exception: a press shows Confirm and Cancel.

  The hold's progress is the button filling from the start edge. With reduced
  motion it advances in four steps instead of smoothly.
-->
<script lang="ts">
  import type { IconName } from "@jetlag/tokens";
  import { untrack } from "svelte";
  import { controlRef } from "../context/control-messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import { useLook } from "../context/look.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { type ButtonSize, type ButtonVariant, DEFAULT_HOLD_MS } from "./button.ts";
  import ButtonFace from "./ButtonFace.svelte";
  import ConfirmPair from "./ConfirmPair.svelte";
  import { createHold, type HoldState } from "./hold.ts";
  import SwipeToConfirm from "./SwipeToConfirm.svelte";

  interface Props {
    label: TextContent;
    onConfirm: () => void;
    onCancel?: (() => void) | undefined;
    /** How long to hold, in milliseconds. */
    durationMs?: number;
    /** `twoStep` skips the gesture. It follows the user's confirm preference. */
    mode?: "hold" | "twoStep";
    /** `auto`: a hold on the web, a swipe on iOS and Android. */
    gesture?: "auto" | "hold" | "slide";
    variant?: ButtonVariant;
    size?: ButtonSize;
    icon?: IconName | undefined;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    fullWidth?: boolean;
    /** Text under the control. Defaults to "Hold to confirm" or "Swipe to confirm". */
    hint?: TextContent | undefined;
    showHint?: boolean;
  }

  const {
    label,
    onConfirm,
    onCancel,
    durationMs = DEFAULT_HOLD_MS,
    mode = "hold",
    gesture = "auto",
    variant = "primary",
    size = "md",
    icon,
    disabled = false,
    disabledReason,
    fullWidth = false,
    hint,
    showHint = true,
  }: Props = $props();

  const look = useLook();
  const slide = $derived(
    gesture === "auto" ? look.value !== "web" : gesture === "slide",
  );
  const guarded = $derived(mode === "hold");

  const hintId = $props.id();
  let element = $state<HTMLButtonElement>();
  let holdState = $state<HoldState>("idle");
  let confirming = $state(false);
  // A pointer press or a held key ends in a click. That click is not an
  // activation: only assistive technology clicks with neither.
  let pointerSeen = false;

  // A hold or a slide that completes lands with a light impact.
  const haptics = useHaptics();

  const hold = createHold({
    get durationMs() {
      return durationMs;
    },
    onConfirm: () => {
      haptics.impact("light");
      onConfirm();
    },
    onCancel: () => onCancel?.(),
    // Also called from `blur`, which the browser fires while Svelte tears down
    // the block that holds a focused button (a confirmed hold closes the
    // screen it was on). A write inside a block effect is an error unless it
    // is untracked, and it is no dependency of the teardown.
    onChange: (state) => untrack(() => (holdState = state)),
  });

  $effect(() => {
    const target = element;
    // `bind:this` sets null, not undefined, when the button goes away.
    if (target == null || disabled || !guarded || slide) return;
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      pointerSeen = true;
      target.setPointerCapture(event.pointerId);
      hold.start();
    };
    const up = (): void => hold.release();
    // A long press on a touch screen would open the context menu.
    const menu = (event: Event): void => event.preventDefault();
    // Space and Enter hold like a press. Their own click is cancelled.
    const keyDown = (event: KeyboardEvent): void => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (event.repeat) return;
      hold.start();
    };
    const keyUp = (event: KeyboardEvent): void => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      hold.release();
    };
    target.addEventListener("pointerdown", down);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
    target.addEventListener("contextmenu", menu);
    target.addEventListener("keydown", keyDown);
    target.addEventListener("keyup", keyUp);
    target.addEventListener("blur", up);
    return () => {
      target.removeEventListener("pointerdown", down);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      target.removeEventListener("contextmenu", menu);
      target.removeEventListener("keydown", keyDown);
      target.removeEventListener("keyup", keyUp);
      target.removeEventListener("blur", up);
    };
  });

  // The progress: a fill that moves in from the start edge, behind the
  // label, in the button's shape. Transform only.
  let bar = $state<HTMLSpanElement>();
  let barAnimation: Animation | undefined;

  function reducedMotion(target: Element): boolean {
    const motion = target.closest("[data-motion]")?.getAttribute("data-motion");
    return motion === "reduced" ||
      (motion !== "full" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  $effect(() => {
    const state = holdState;
    const node = bar;
    if (node == null) return;
    const rtl = getComputedStyle(node).direction === "rtl";
    const away = rtl ? "translateX(100%)" : "translateX(-100%)";
    if (state === "holding") {
      barAnimation?.cancel();
      barAnimation = node.animate({ transform: [away, "translateX(0)"] }, {
        duration: durationMs,
        easing: reducedMotion(node) ? "steps(4, end)" : "linear",
        fill: "forwards",
      });
    } else if (state === "cancelled") {
      const progress = Number(
        barAnimation?.effect?.getComputedTiming().progress ?? 0,
      );
      barAnimation?.cancel();
      const from = (rtl ? 1 - progress : progress - 1) * 100;
      barAnimation = node.animate({ transform: [`translateX(${from}%)`, away] }, {
        duration: 150,
        easing: "ease-out",
      });
    } else if (state === "idle") {
      barAnimation?.cancel();
      barAnimation = undefined;
    }
  });

  function activate(): void {
    if (pointerSeen) {
      pointerSeen = false;
      return;
    }
    // The user's own preference: Confirm and Cancel for every press.
    if (!guarded) {
      confirming = true;
      return;
    }
    // A screen reader's activation: it read the name and the consequence.
    haptics.impact("light");
    onConfirm();
  }

  function confirmed(): void {
    confirming = false;
    onConfirm();
  }

  function cancelled(): void {
    confirming = false;
    onCancel?.();
  }

  const hintMsg = $derived(
    hint ?? controlRef(slide ? "swipeToConfirm" : "holdToConfirm"),
  );
</script>

{#snippet fill()}
  <span class="bar" bind:this={bar}></span>
{/snippet}

<div class="hold" data-full={fullWidth || undefined}>
  {#if confirming}
    <!-- The slider is the primary target height: the pair matches it. -->
    <ConfirmPair
      {label}
      {variant}
      size={slide && guarded && size === "md" ? "lg" : size}
      {fullWidth}
      onConfirm={confirmed}
      onCancel={cancelled}
    />
  {:else if slide && guarded}
    <SwipeToConfirm
      {label}
      {variant}
      {size}
      {disabled}
      {disabledReason}
      {fullWidth}
      describedby={showHint ? hintId : undefined}
      {durationMs}
      onSlide={() => {
        haptics.impact("light");
        onConfirm();
      }}
      onActivate={activate}
    />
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
      progress={guarded ? fill : undefined}
      state={holdState}
      describedby={showHint && guarded ? hintId : undefined}
      onPress={activate}
    />
  {/if}
  {#if showHint && guarded}
    <!-- Kept in place while the pair shows, so nothing moves. -->
    <span class="hint" data-hidden={confirming || undefined}>
      <Text id={hintId} msg={hintMsg} role="caption" tone="secondary" />
    </span>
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

  .bar {
    position: absolute;
    inset: 0;
    background: color-mix(in srgb, currentColor 30%, transparent);
    transform: translateX(-100%);
    will-change: transform;
  }

  .bar:dir(rtl) {
    transform: translateX(100%);
  }

  .hint {
    display: block;
    text-align: start;
  }

  .hint[data-hidden] {
    visibility: hidden;
  }
</style>
