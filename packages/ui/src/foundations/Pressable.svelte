<!--
  The base for everything that can be pressed (04 §5.1): press, hover, focus
  and disabled states, a hit area of at least 48 px, and the look's own press
  feedback. It draws no background of its own: buttons, list rows and chips
  build on it.

  Press feedback follows the nearest look, which the control writes as its own
  `data-look`: iOS fades the whole control and keeps the fade for at least the
  `--wp-motion-press-min` token, so a quick tap is seen; Android grows a
  ripple from the touch point (from the centre for the keyboard) and lets it
  finish before it fades; the web tints with a state layer. With reduced
  motion there is no ripple, only the state layer.

  Name it with `label` when its content has no text of its own (an icon).
  A parent can set `--wp-pressable-bg` and `--wp-pressable-fg` to colour it.
  A disabled control that has a `disabledReason` stays focusable, so the
  reason can be reached, and presses do nothing.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useLook } from "../context/look.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import type { TextContent } from "../msg.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import {
    isInside,
    parseDuration,
    pointInside,
    rippleTransform,
  } from "./ripple.ts";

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
    /** Marks the current item of a navigation (`aria-current`). */
    current?: "page" | undefined;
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
    current,
    hitSlop = "auto",
    radius = "inherit",
    describedby,
    element = $bindable(),
    children,
  }: Props = $props();

  const messages = getMessagesContext();
  const look = useLook();
  const theme = getOptionalThemeContext();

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

  let layer = $state<HTMLSpanElement>();
  // iOS: the pressed fade, held for the minimum time.
  let held = $state(false);

  function press(): void {
    if (!inert) onPress?.();
  }

  function reducedMotion(): boolean {
    const motion = theme?.motion ?? "system";
    if (motion === "reduced") return true;
    return motion === "system" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** Reads a duration token in milliseconds from the control's own scope. */
  function token(target: Element, name: string, fallback: number): number {
    return parseDuration(getComputedStyle(target).getPropertyValue(name), fallback);
  }

  // One ripple per press. It expands for at least the expand duration, and
  // fades only when that is over and the press has ended.
  interface Ripple {
    released: boolean;
    expanded: boolean;
    fade(): void;
  }

  function startRipple(target: HTMLButtonElement, origin: "pointer" | "centre", event?: PointerEvent): Ripple | undefined {
    if (layer === undefined || reducedMotion()) return undefined;
    const rect = target.getBoundingClientRect();
    const box = { width: rect.width, height: rect.height };
    const at = origin === "pointer" && event !== undefined
      ? pointInside(event, rect)
      : { x: box.width / 2, y: box.height / 2 };
    const node = document.createElement("span");
    node.className = "wp-ripple";
    layer.append(node);
    const expand = token(target, "--wp-motion-ripple-expand", 450);
    const fadeMs = token(target, "--wp-motion-ripple-fade", 150);
    const state: Ripple = {
      released: false,
      expanded: false,
      fade() {
        if (!state.released || !state.expanded) return;
        node
          .animate({ opacity: [1, 0] }, { duration: fadeMs, easing: "linear", fill: "forwards" })
          .finished.then(() => node.remove(), () => node.remove());
      },
    };
    node
      .animate(
        { transform: [rippleTransform(at, box, 0.01), rippleTransform(at, box, 1)] },
        { duration: expand, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "forwards" },
      )
      .finished.then(() => {
        state.expanded = true;
        state.fade();
      }, () => node.remove());
    return state;
  }

  $effect(() => {
    const target = element;
    if (target === undefined || inert) return;
    const android = look.value === "android";
    const ios = look.value === "ios";
    let current: Ripple | undefined;
    let minTimer: ReturnType<typeof setTimeout> | undefined;
    let minDone = true;
    let released = true;

    const end = (): void => {
      if (current !== undefined) {
        current.released = true;
        current.fade();
        current = undefined;
      }
      released = true;
      if (minDone) held = false;
    };
    // Dragging off the control cancels the press (the click will not follow).
    const cancel = (): void => {
      clearTimeout(minTimer);
      minDone = true;
      end();
      held = false;
    };
    const down = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      if (android) current = startRipple(target, "pointer", event);
      if (ios) {
        held = true;
        released = false;
        minDone = false;
        clearTimeout(minTimer);
        minTimer = setTimeout(() => {
          minDone = true;
          if (released) held = false;
        }, token(target, "--wp-motion-press-min", 100));
      }
    };
    const move = (event: PointerEvent): void => {
      if (released || event.buttons === 0) return;
      const rect = target.getBoundingClientRect();
      if (!isInside(pointInside(event, rect), rect)) cancel();
    };
    const keyDown = (event: KeyboardEvent): void => {
      if (event.repeat || (event.key !== "Enter" && event.key !== " ")) return;
      if (android) current = startRipple(target, "centre");
    };

    target.addEventListener("pointerdown", down);
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", cancel);
    target.addEventListener("pointerleave", cancel);
    target.addEventListener("keydown", keyDown);
    target.addEventListener("keyup", end);
    target.addEventListener("blur", end);
    return () => {
      clearTimeout(minTimer);
      target.removeEventListener("pointerdown", down);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", cancel);
      target.removeEventListener("pointerleave", cancel);
      target.removeEventListener("keydown", keyDown);
      target.removeEventListener("keyup", end);
      target.removeEventListener("blur", end);
      held = false;
    };
  });
</script>

<button
  bind:this={element}
  type="button"
  class="pressable"
  data-look={look.value}
  data-hit-slop={hitSlop}
  data-radius={radius}
  data-held={held || undefined}
  disabled={nativeDisabled}
  aria-disabled={reason === undefined ? undefined : true}
  aria-busy={busy || undefined}
  aria-pressed={pressed}
  aria-current={current}
  aria-label={label === undefined ? undefined : messages.resolve(label)}
  aria-describedby={describedBy}
  onclick={press}
>
  <span class="layer" bind:this={layer} aria-hidden="true">
    <span class="state"></span>
  </span>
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

  /* The feedback layer is clipped by the control's radius. It is a child, so
     the focus ring (an outline of the control) is not clipped with it. */
  .layer {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
  }

  /* The state layer: hover and press tint. */
  .state {
    position: absolute;
    inset: 0;
    background: currentColor;
    opacity: 0;
    transition: opacity var(--wp-motion-duration-fast) var(--wp-motion-easing-standard);
  }

  /* The ripple is made by script, one element per press. Its size is
     RIPPLE_BASE (ripple.ts). It is placed with the pointer's own coordinates,
     so it uses the physical left and top. */
  .layer :global(.wp-ripple) {
    position: absolute;
    left: 0;
    top: 0;
    inline-size: 200px;
    block-size: 200px;
    border-radius: 50%;
    background: color-mix(in srgb, currentColor 16%, transparent);
    will-change: transform, opacity;
    transform: scale(0);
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
  .pressable[aria-pressed="true"] .state {
    opacity: 0.16;
  }

  @media (hover: hover) {
    .pressable:hover:not(:disabled, [aria-disabled="true"]) .state {
      opacity: 0.08;
    }
  }

  .pressable:active:not(:disabled, [aria-disabled="true"]) .state {
    opacity: 0.12;
  }

  /* iOS: the whole control fades while pressed, with no state layer. The fade
     is held for the minimum press time by script (`data-held`). */
  .pressable[data-look="ios"]:not([aria-pressed="true"]) .state {
    display: none;
  }

  .pressable[data-look="ios"][data-held]:not(:disabled, [aria-disabled="true"]) {
    opacity: 0.55;
    transition-duration: 0ms;
  }

  /* Android: the ripple does the press, so :active adds no extra layer. */
  .pressable[data-look="android"]:active:not(:disabled, [aria-disabled="true"]) .state {
    opacity: 0.08;
  }

  @media (forced-colors: active) {
    .pressable:focus-visible {
      outline-color: Highlight;
    }
  }
</style>
