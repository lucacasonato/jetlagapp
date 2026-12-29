<!--
  The confirm gesture of HoldToConfirm on iOS and Android (04 §5.2): a track
  with the label and a thumb that is dragged to the far end. Letting go before
  the end springs the thumb back. Use HoldToConfirm, not this.

  The thumb is a real button. Dragging is the gesture. A press with no drag
  nudges the thumb to show what to do. Space or Enter, held on the thumb,
  moves it along the track in `durationMs` and confirms at the end; letting
  go early springs it back. A screen reader's activation (a click with no
  pointer press or key before it) calls `onActivate`. With reduced motion the
  thumb follows the finger but nothing springs or nudges.

  The thumb is at least the minimum target size, so the track is the primary
  target height. The trail behind the thumb is a pill that ends under it, the
  label fades as the thumb covers it, and at the end the thumb shows a check.
-->
<script lang="ts">
  import { getMessagesContext } from "../context/messages.ts";
  import Icon from "../foundations/Icon.svelte";
  import { readSpring } from "../foundations/spring.ts";
  import Text from "../foundations/Text.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import type { TextContent } from "../msg.ts";
  import type { ButtonSize, ButtonVariant } from "./button.ts";

  interface Props {
    label: TextContent;
    /** The thumb reached the end. */
    onSlide: () => void;
    /** A screen reader's activation. */
    onActivate: () => void;
    /** How long Space or Enter is held to slide the thumb to the end. */
    durationMs?: number;
    variant?: ButtonVariant;
    size?: ButtonSize;
    disabled?: boolean;
    disabledReason?: TextContent | undefined;
    fullWidth?: boolean;
    describedby?: string | undefined;
  }

  let {
    label,
    onSlide,
    onActivate,
    durationMs = 600,
    variant = "primary",
    size = "md",
    disabled = false,
    disabledReason,
    fullWidth = false,
    describedby,
  }: Props = $props();

  /** The share of the way after which letting go confirms. */
  const THRESHOLD = 0.9;
  /** How long the thumb stays at the end before it returns. */
  const RESET_MS = 900;

  const messages = getMessagesContext();
  const reason = $derived(
    disabled && disabledReason !== undefined
      ? messages.resolve(disabledReason)
      : undefined,
  );
  const reasonId = $props.id();
  const describedBy = $derived(
    [describedby, reason === undefined ? undefined : reasonId]
      .filter((id) => id !== undefined)
      .join(" ") || undefined,
  );

  // `data-state`: idle, dragging or confirmed.
  let phase = $state<"idle" | "dragging" | "confirmed">("idle");
  let root = $state<HTMLElement>();
  let thumb = $state<HTMLButtonElement>();
  let track = $state<HTMLElement>();
  let fill = $state<HTMLElement>();

  let dragging = false;
  let moved = false;
  let startX = 0;
  let maxX = 0;
  let sign = 1;
  // Distance of the thumb from its start, towards the end, in pixels. The
  // direction (RTL) is applied in CSS.
  let offset = $state(0);
  // How far along the track the thumb is, 0 to 1 (fades the label).
  let travel = $state(1);
  const progress = $derived(travel > 0 ? Math.min(1, offset / travel) : 0);
  // A pointer press ends in a click. The click is not an activation.
  let pointerSeen = false;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let animations: Animation[] = [];

  function reduced(): boolean {
    const motion = root?.closest("[data-motion]")?.getAttribute("data-motion");
    if (motion === "reduced") return true;
    return motion !== "full" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function place(px: number): void {
    offset = px;
  }

  function stopAnimations(): void {
    for (const animation of animations) animation.cancel();
    animations = [];
  }

  /** Moves the thumb and the fill to `to` on a spring (instant when reduced). */
  function animateTo(to: number, nudge = false): void {
    if (thumb == null || fill == null) return;
    const from = offset;
    stopAnimations();
    place(to);
    if (reduced() || from === to) return;
    const spring = readSpring(thumb, nudge ? "bouncy" : "default");
    const options = { duration: spring.durationMs, easing: spring.easing };
    const move = (px: number) => `translateX(${sign * px}px)`;
    animations = [
      thumb.animate({ transform: [move(from), move(to)] }, options),
      fill.animate(
        {
          transform: [
            `translateX(calc(${sign * from}px - ${sign} * (100% - var(--wp-slide-thumb))))`,
            `translateX(calc(${sign * to}px - ${sign} * (100% - var(--wp-slide-thumb))))`,
          ],
        },
        options,
      ),
    ];
  }

  function nudge(): void {
    if (reduced() || thumb == null) return;
    animateTo(Math.min(28, maxX / 4), true);
    setTimeout(() => {
      if (!dragging && phase !== "confirmed") animateTo(0);
    }, 180);
  }

  function measure(): void {
    if (track == null || thumb == null || root == null) return;
    sign = getComputedStyle(root).direction === "rtl" ? -1 : 1;
    const inset = Number.parseFloat(
      getComputedStyle(root).getPropertyValue("--wp-slide-inset"),
    ) || 0;
    maxX = Math.max(0, track.clientWidth - thumb.offsetWidth - inset * 2);
    travel = maxX;
  }

  const inert = $derived(disabled);

  function down(event: PointerEvent): void {
    if (event.button !== 0 || thumb == null) return;
    pointerSeen = true;
    if (inert || phase === "confirmed") return;
    measure();
    clearTimeout(resetTimer);
    stopAnimations();
    dragging = true;
    moved = false;
    startX = event.clientX;
    phase = "dragging";
    thumb.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent): void {
    if (!dragging) return;
    const dx = (event.clientX - startX) * sign;
    if (Math.abs(dx) > 4) moved = true;
    place(Math.min(maxX, Math.max(0, dx)));
  }

  function up(): void {
    if (!dragging) return;
    dragging = false;
    if (maxX > 0 && offset >= maxX * THRESHOLD) {
      phase = "confirmed";
      animateTo(maxX);
      onSlide();
      resetTimer = setTimeout(() => {
        phase = "idle";
        animateTo(0);
      }, RESET_MS);
    } else {
      phase = "idle";
      animateTo(0);
      if (!moved) nudge();
    }
  }

  // A held key slides the thumb at an even pace; letting go early springs
  // it back. The key's own click is cancelled.
  let keyFrame = 0;
  let keyStart = 0;

  function keyStep(now: number): void {
    if (!dragging) return;
    if (keyStart === 0) keyStart = now;
    const share = Math.min(1, (now - keyStart) / Math.max(1, durationMs));
    place(maxX * share);
    if (share >= 1) {
      up();
      return;
    }
    keyFrame = requestAnimationFrame(keyStep);
  }

  function keyDown(event: KeyboardEvent): void {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    if (event.repeat || inert || phase === "confirmed" || dragging) return;
    measure();
    clearTimeout(resetTimer);
    stopAnimations();
    dragging = true;
    moved = true;
    keyStart = 0;
    phase = "dragging";
    keyFrame = requestAnimationFrame(keyStep);
  }

  function keyUp(event: KeyboardEvent): void {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    cancelAnimationFrame(keyFrame);
    up();
  }

  function click(): void {
    if (pointerSeen) {
      pointerSeen = false;
      return;
    }
    if (!inert) onActivate();
  }

  $effect(() => () => {
    clearTimeout(resetTimer);
    cancelAnimationFrame(keyFrame);
  });
</script>

<span
  class="slide"
  role="group"
  aria-disabled={disabled || undefined}
  bind:this={root}
  data-variant={variant}
  data-size={size}
  data-state={phase}
  data-disabled={disabled || undefined}
  data-full={fullWidth || undefined}
  style:--wp-slide-x={offset}
  style:--wp-slide-p={progress}
>
  <span class="track" bind:this={track}>
    <span class="trail" aria-hidden="true"><span class="fill" bind:this={fill}></span></span>
    <span class="label"><Text msg={label} role="label" tone="inherit" /></span>
  </span>
  <button
    bind:this={thumb}
    type="button"
    class="thumb"
    disabled={disabled && reason === undefined}
    aria-disabled={reason === undefined ? undefined : true}
    aria-label={messages.resolve(label)}
    aria-describedby={describedBy}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onkeydown={keyDown}
    onkeyup={keyUp}
    onblur={() => {
      cancelAnimationFrame(keyFrame);
      up();
    }}
    onclick={click}
  >
    {#if phase === "confirmed"}
      <span class="mark" aria-hidden="true"><Icon name="ui.check" size="md" /></span>
    {:else}
      <span class="arrow" aria-hidden="true"><Icon name="ui.chevronRight" size="md" /></span>
    {/if}
  </button>
  {#if reason !== undefined}
    <VisuallyHidden id={reasonId}>{reason}</VisuallyHidden>
  {/if}
</span>

<style>
  .slide {
    --wp-slide-solid: var(--wp-accent-solid);
    --wp-slide-on-solid: var(--wp-on-accent-solid);
    /* The thumb is the target: at least 48 px, so the track is 56. */
    --wp-slide-min: var(--wp-size-target-primary);
    --wp-slide-inset: var(--wp-space-100);
    --wp-slide-thumb: calc(var(--wp-slide-min) - var(--wp-slide-inset) * 2);
    --wp-slide-sign: 1;
    position: relative;
    display: inline-grid;
    box-sizing: border-box;
    min-inline-size: min(100%, 15rem);
    max-inline-size: 100%;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .slide:dir(rtl) {
    --wp-slide-sign: -1;
  }

  .slide[data-full] {
    display: grid;
  }

  .slide[data-size="hero"] {
    --wp-slide-min: var(--wp-size-target-hero);
  }

  .slide[data-variant="destructive"] {
    --wp-slide-solid: var(--wp-sys-status-pending-urgent-solid);
    --wp-slide-on-solid: var(--wp-sys-status-pending-urgent-on-solid);
  }

  .slide[data-disabled] {
    --wp-slide-solid: var(--wp-sys-text-disabled);
    --wp-slide-on-solid: var(--wp-sys-surface-sunken);
  }

  /* The track is the tinted shape. The label is centred between the room the
     thumb needs on each side, so it stays centred and wraps instead of being
     cut off. */
  .track {
    position: relative;
    display: grid;
    align-items: center;
    box-sizing: border-box;
    min-block-size: var(--wp-slide-min);
    padding-block: var(--wp-space-100);
    padding-inline-start: calc(var(--wp-slide-thumb) + var(--wp-slide-inset) + var(--wp-space-300));
    padding-inline-end: var(--wp-space-500);
    /* A pill, but not an oval when a long label makes the track tall. */
    border-radius: calc(var(--wp-slide-min) / 2);
    overflow: hidden;
    background: color-mix(in srgb, var(--wp-slide-solid) 16%, var(--wp-sys-surface-base));
    color: var(--wp-sys-text-primary);
    text-align: center;
  }

  .slide[data-disabled] .track {
    background: color-mix(in srgb, var(--wp-sys-text-primary) 10%, transparent);
    color: var(--wp-sys-text-disabled);
  }

  /* The label fades as the thumb moves over it. */
  .label {
    position: relative;
    min-inline-size: 0;
    overflow-wrap: anywhere;
    hyphens: manual;
    opacity: max(0, 1 - var(--wp-slide-p, 0) * 1.6);
    transition: opacity var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .slide[data-state="dragging"] .label {
    transition: none;
  }

  /* The trail behind the thumb: a pill from the start of the track to the
     thumb, with the thumb's own round end, hidden under it at rest. The fill
     is laid out at the trail's width and moved with a transform. */
  .trail {
    position: absolute;
    inset-block: 0;
    inset-inline: var(--wp-slide-inset);
    block-size: var(--wp-slide-thumb);
    margin-block: auto;
    border-radius: calc(var(--wp-slide-thumb) / 2);
    overflow: hidden;
  }

  .fill {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: color-mix(in srgb, var(--wp-slide-solid) 30%, transparent);
    transform: translateX(
      calc(
        var(--wp-slide-x) * var(--wp-slide-sign) * 1px - var(--wp-slide-sign) *
          (100% - var(--wp-slide-thumb))
      )
    );
    will-change: transform;
  }

  .thumb {
    position: absolute;
    inset-block: 0;
    inset-inline-start: var(--wp-slide-inset);
    margin-block: auto;
    inline-size: var(--wp-slide-thumb);
    block-size: var(--wp-slide-thumb);
    box-sizing: border-box;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--wp-slide-solid);
    color: var(--wp-slide-on-solid);
    box-shadow: var(--wp-elevation-1-shadow);
    cursor: grab;
    touch-action: none;
    transform: translateX(calc(var(--wp-slide-x) * var(--wp-slide-sign) * 1px));
    will-change: transform;
    -webkit-tap-highlight-color: transparent;
  }

  .slide[data-state="dragging"] .thumb {
    cursor: grabbing;
  }

  .thumb:disabled,
  .thumb[aria-disabled="true"] {
    cursor: not-allowed;
  }

  .arrow,
  .mark {
    display: inline-flex;
  }

  .slide[data-disabled] .thumb {
    box-shadow: none;
  }

  .arrow:dir(rtl) {
    transform: scaleX(-1);
  }

  .thumb:focus-visible {
    outline: 3px solid var(--wp-sys-focus-ring);
    outline-offset: 2px;
    box-shadow: 0 0 0 2px var(--wp-sys-focus-halo);
  }

  @media (forced-colors: active) {
    .track {
      border: 1px solid ButtonText;
    }

    .thumb {
      border: 1px solid ButtonText;
    }

    .thumb:focus-visible {
      outline-color: Highlight;
    }
  }
</style>
