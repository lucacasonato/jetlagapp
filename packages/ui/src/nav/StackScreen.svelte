<!--
  One screen of the navigation stack (04 §3.5, 05 §1.4). The router renders
  one per route, inside a `StackHost`. It draws the `TopBar` from its props
  (title, back, actions) and a body that scrolls. A large title collapses
  into the bar as the body scrolls.

  Going back. `onBack` pops the screen and shows the back button. It is asked
  through the back chain (`handleBack`), so an open dialog closes first and a
  `BackHandler` in the screen can say no. With `backBehaviour="confirm"` the
  screen asks `confirm` ("leave this form?") before it calls `onBack`.

  iOS look: a swipe from the start edge drags the screen away, with the
  screen below sliding in behind it. The drag is interruptible: pressing the
  screen while it settles takes it again from where it is. A release past 40%
  of the width, or a quick flick, goes back; otherwise the screen springs
  back. The back button slides the screen out the same way, and the keyboard
  goes back without a slide.

  The router may keep only this screen mounted. With `ghostBelow`, a screen
  whose `onBack` goes back in the history, the host shows the ghost of the
  screen below (`ghosts.ts`, a copy the router took before the push) under the
  dragged or leaving screen, if there is one. The screen that mounts after the
  pop does not enter again.

  Android: the shell forwards predictive back progress (`backProgress`,
  `backCommit`, `backCancel`). The screen shrinks and moves towards the edge
  as a preview, then leaves or springs back.

  Reduced motion: the drag still follows the finger, and the release, the
  preview and the entrance are instant.

  `presentation`: `push` enters from the end side, `modal` and `sheet` from the
  bottom, `fullScreen` fades in. `animateEnter={false}` skips the entrance
  (the first screen of a stack).
-->
<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import { parseDuration } from "../foundations/ripple.ts";
  import Dialog from "../overlays/Dialog.svelte";
  import type { TextContent } from "../msg.ts";
  import {
    type BackEdge,
    type BackResult,
    handleBack,
    registerBackHandler,
    registerPredictiveTarget,
  } from "./back.ts";
  import { currentGhost, markPopArrival, takePopArrival } from "./ghosts.ts";
  import { prefersReducedMotion } from "./motion.ts";
  import { nativeStack } from "./native-stack.ts";
  import { setScreenFootContext } from "./screen-foot.ts";
  import { getStackHostContext } from "./stack-context.ts";
  import {
    alongDirection,
    decideRelease,
    inEdgeZone,
    isSettled,
    type Motion,
    previewStyle,
    progressOf,
    SLOP,
    springStep,
    STILL_MS,
  } from "./swipe.ts";
  import TopBar from "./TopBar.svelte";
  import type {
    BackBehaviour,
    BackConfirm,
    BarAction,
    StackPresentation,
  } from "./types.ts";

  interface Props {
    id: string;
    title: TextContent;
    subtitle?: TextContent | undefined;
    presentation?: StackPresentation;
    /** Pops this screen. Without it there is no back button (a root screen). */
    onBack?: (() => void) | undefined;
    backBehaviour?: BackBehaviour;
    /** The question `backBehaviour="confirm"` asks. */
    confirm?: BackConfirm | undefined;
    /** `onBack` goes back in the history: show the screen below behind a swipe or a pop. */
    ghostBelow?: boolean;
    /** iOS: the previous screen's title. */
    backTitle?: TextContent | undefined;
    leading?: BarAction | undefined;
    trailing?: readonly BarAction[];
    largeTitle?: boolean;
    /**
     * Draws no bar, for a screen that brings its own (the map) or whose own
     * heading is the title. The screen then pads for the top inset itself, and
     * its background still runs edge to edge.
     */
    bar?: boolean;
    /**
     * Runs on under a floating tab bar to the bottom edge (iOS, `AppShell`),
     * as a map does. The content gets the height the bar covers as
     * `--wp-under-bar`, to keep what it draws at the bottom above the bar.
     */
    underBar?: boolean;
    animateEnter?: boolean;
    children: Snippet;
  }

  const {
    id,
    title,
    subtitle,
    presentation = "push",
    onBack,
    backBehaviour = "default",
    confirm,
    ghostBelow = false,
    backTitle,
    leading,
    trailing = [],
    largeTitle = false,
    bar: wantsBar = true,
    underBar = false,
    animateEnter = true,
    children,
  }: Props = $props();

  // The shell's native stack draws the bar and the transitions. A large
  // title stays in the page: it collapses as the body scrolls, which the
  // native one cannot follow.
  const native = nativeStack();
  const bar = $derived(wantsBar && (!native || largeTitle));

  const theme = getThemeContext();
  const uid = $props.id();
  const titleId = `${uid}-title`;

  // The screen that an animated pop returns to is already in place as a
  // ghost: it does not enter again.
  // svelte-ignore state_referenced_locally
  const enters = animateEnter && !native && !takePopArrival();

  let root = $state<HTMLElement>();
  let body = $state<HTMLElement>();
  let width = $state(0);
  let scrolled = $state(false);
  let confirming = $state(false);

  const dir = $derived<1 | -1>(theme.dir === "rtl" ? -1 : 1);
  const swipeable = $derived(
    !native && theme.look === "ios" && presentation === "push" &&
      onBack !== undefined,
  );

  // Swipe state: the offset along the reading direction, in pixels.
  let offset = $state(0);
  let dragging = $state(false);
  let settling = $state(false);
  let preview = $state<{ readonly p: number; readonly edge: BackEdge }>();
  let leaving = $state(false);
  let frame = 0;
  let velocity = 0; // px/ms of the last drag, towards leaving
  let gestureBack = false;
  let buttonBack = false;
  let popped = false;

  function stopSettling(): void {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
    settling = false;
  }

  /** Moves the offset to `target` with a spring. Calls `done` when it arrives. */
  function settle(target: number, done?: () => void): void {
    stopSettling();
    if (prefersReducedMotion(theme)) {
      offset = target;
      done?.();
      return;
    }
    settling = true;
    let motion: Motion = { x: offset, v: velocity * 1000 };
    let last = performance.now();
    const tick = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      motion = springStep(motion, target, dt);
      if (isSettled(motion, target)) {
        offset = target;
        settling = false;
        frame = 0;
        done?.();
        return;
      }
      offset = Math.max(0, motion.x);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  function pop(): void {
    popped = true;
    onBack?.();
  }

  /** The screen is gone: pops, and tells the screen below not to enter. */
  function popOut(): void {
    if (host?.ghostShown() === true) markPopArrival();
    onBack?.();
  }

  /** Whether the back button can slide this screen out over a ghost. */
  function slidesOut(): boolean {
    return swipeable && width > 0 && !prefersReducedMotion(theme) &&
      ghostBelow && currentGhost() !== undefined;
  }

  /** The exit of a predictive back preview: shrink away, then pop. */
  function leavePreview(): void {
    if (prefersReducedMotion(theme) || root === undefined) {
      pop();
      return;
    }
    const ms = parseDuration(
      getComputedStyle(root).getPropertyValue("--wp-motion-duration-base"),
      200,
    );
    leaving = true;
    popped = true;
    setTimeout(() => onBack?.(), ms);
  }

  /** What the back chain asks of this screen. */
  function ownBack(): BackResult {
    if (onBack === undefined) return "default";
    if (backBehaviour === "confirm" && confirm !== undefined) {
      confirming = true;
      return "handled";
    }
    if (gestureBack && preview !== undefined) leavePreview();
    else if (gestureBack && offset > 0) {
      popped = true;
      settle(width, popOut);
    } else if (buttonBack && slidesOut()) {
      popped = true;
      velocity = 0;
      settle(width, popOut);
    } else pop();
    return "handled";
  }

  /** A press of the back button: the chain, with a slide out where it can. */
  function pressBack(): void {
    buttonBack = true;
    try {
      handleBack();
    } finally {
      buttonBack = false;
    }
  }

  /** A back request that came from a gesture. Springs back if nobody popped. */
  function commitGesture(): BackResult {
    gestureBack = true;
    popped = false;
    const result = handleBack();
    gestureBack = false;
    if (!popped) {
      preview = undefined;
      if (offset > 0) settle(0);
    }
    return result;
  }

  onMount(() => {
    if (onBack === undefined) return;
    // In the native stack a plain pop is the shell's: only a question
    // ("leave this form?") makes the screen want back, which stops the swipe.
    const stopHandler = native
      ? registerBackHandler(
        ownBack,
        () => backBehaviour === "confirm" && confirm !== undefined,
      )
      : registerBackHandler(ownBack);
    const stopTarget = registerPredictiveTarget({
      progress(p, edge) {
        if (prefersReducedMotion(theme)) return;
        preview = { p, edge };
      },
      commit: commitGesture,
      cancel() {
        preview = undefined;
      },
    });
    return () => {
      stopHandler();
      stopTarget();
    };
  });

  // The swipe. A press on the edge strip, or anywhere while the screen is
  // still settling, starts a drag.
  interface Drag {
    readonly id: number;
    readonly startX: number;
    readonly startOffset: number;
    lastX: number;
    lastTime: number;
    active: boolean;
  }
  let drag: Drag | undefined;

  function down(event: PointerEvent): void {
    if (!swipeable || event.button !== 0 || drag !== undefined || root === undefined) {
      return;
    }
    const grabbing = settling || offset > 0;
    if (!grabbing && !inEdgeZone(event.clientX, root.getBoundingClientRect(), dir)) {
      return;
    }
    // A swipe must not select text or start a native drag of the selection:
    // WebKit then stops sending pointer events and the swipe never ends.
    event.preventDefault();
    globalThis.getSelection()?.removeAllRanges();
    stopSettling();
    velocity = 0;
    drag = {
      id: event.pointerId,
      startX: event.clientX,
      startOffset: offset,
      lastX: event.clientX,
      lastTime: event.timeStamp,
      active: grabbing,
    };
    dragging = grabbing;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancelDrag);
  }

  function stopListening(): void {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancelDrag);
  }

  function move(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const dx = alongDirection(event.clientX, drag.startX, dir);
    if (!drag.active) {
      if (Math.abs(dx) < SLOP) return;
      drag.active = true;
      dragging = true;
    }
    const elapsed = event.timeStamp - drag.lastTime;
    if (elapsed > 0) {
      const step = alongDirection(event.clientX, drag.lastX, dir) / elapsed;
      velocity = velocity * 0.6 + step * 0.4;
    }
    drag.lastX = event.clientX;
    drag.lastTime = event.timeStamp;
    offset = Math.min(width, Math.max(0, drag.startOffset + dx));
  }

  function up(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const done = drag;
    drag = undefined;
    stopListening();
    dragging = false;
    if (!done.active) return;
    // A finger that rested before it lifted is not a flick.
    if (event.timeStamp - done.lastTime > STILL_MS) velocity = 0;
    if (decideRelease(offset, width, velocity) === "commit") commitGesture();
    else settle(0);
  }

  function cancelDrag(): void {
    if (drag === undefined) return;
    const wasActive = drag.active;
    drag = undefined;
    stopListening();
    dragging = false;
    if (wasActive) settle(0);
  }

  // A screen that goes away mid-gesture leaves nothing running.
  $effect(() => () => {
    stopListening();
    stopSettling();
  });

  // The screen below follows the drag through the host's variables.
  const host = getStackHostContext();
  $effect(() => {
    host?.setDrag(
      offset > 0 || dragging ? progressOf(offset, width) : undefined,
      swipeable && ghostBelow,
    );
  });
  $effect(() => () => host?.setDrag(undefined));

  // Body scroll: a large title collapses after a few pixels.
  function onScroll(): void {
    scrolled = (body?.scrollTop ?? 0) > 8;
  }

  // The screen's pinned actions (`PinnedFoot`): drawn under the body, which is
  // the only thing here that scrolls.
  let foot = $state.raw<Snippet>();
  let claimed = $state.raw<readonly BarAction[]>([]);
  setScreenFootContext({
    claim(next) {
      foot = next;
      return () => {
        if (foot === next) foot = undefined;
      };
    },
    claimActions(next) {
      claimed = next;
      return () => {
        if (claimed === next) claimed = [];
      };
    },
  });
  // The bar's actions: the props', then what the screen's content claimed.
  const actions = $derived<readonly BarAction[]>(
    claimed.length === 0 ? trailing : [...trailing, ...claimed],
  );

  // A body that scrolls takes focus, so the keyboard can scroll it.
  let scrollable = $state(false);
  $effect(() => {
    const el = body;
    if (el === undefined) return;
    const update = (): void => {
      scrollable = el.scrollHeight > el.clientHeight;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  });

  // The position as unitless numbers (pixels, a scale) for the stylesheet.
  // Leaving: the stylesheet takes it from here, with a transition.
  const shape = $derived(
    preview === undefined || leaving
      ? undefined
      : previewStyle(preview.p, preview.edge, width),
  );
  const shiftX = $derived(shape?.translate ?? offset * dir);
</script>

<div
  class="screen"
  bind:this={root}
  bind:clientWidth={width}
  data-stack-screen
  data-screen-id={id}
  data-presentation={presentation}
  data-look={theme.look}
  data-enter={enters || undefined}
  data-bar={bar || undefined}
  data-under-bar={underBar || undefined}
  data-foot={foot !== undefined || undefined}
  data-moving={offset > 0 || undefined}
  data-previewing={preview !== undefined || undefined}
  data-leaving={leaving || undefined}
  style:--wp-screen-x={shiftX}
  style:--wp-screen-scale={shape?.scale ?? 1}
  style:--wp-screen-radius={shape?.radius ?? 0}
>
  {#if bar}
    <div class="bar">
      <TopBar
        {title}
        {subtitle}
        {backTitle}
        {leading}
        trailing={actions}
        {largeTitle}
        {titleId}
        collapsed={scrolled}
        onBack={onBack === undefined ? undefined : pressBack}
      />
    </div>
  {/if}
  <!-- A scrolling body is focusable so the keyboard can scroll it. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="body"
    data-safe-bottom={host?.safeBottom || undefined}
    data-stack-body
    bind:this={body}
    onscroll={onScroll}
    role={scrollable ? "group" : undefined}
    aria-labelledby={scrollable && bar ? titleId : undefined}
    tabindex={scrollable ? 0 : undefined}
  >
    {@render children()}
  </div>
  {#if foot !== undefined}
    <div class="foot" data-safe-bottom={host?.safeBottom || undefined} data-stack-foot>
      {@render foot()}
    </div>
  {/if}

  {#if swipeable}
    <!-- The swipe is a pointer shortcut: the back button does the same. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="edge" data-edge onpointerdown={down}></div>
    {#if settling || offset > 0}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="catcher" data-catcher onpointerdown={down}></div>
    {/if}
  {/if}
</div>

{#if confirm !== undefined}
  <Dialog
    bind:open={confirming}
    title={confirm.title}
    body={confirm.body}
    actions={[
      { label: confirm.stay, cancel: true, variant: "secondary" },
      { label: confirm.leave, variant: "destructive", onPress: pop },
    ]}
  />
{/if}

<style>
  .screen {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    background: var(--wp-sys-surface-base);
    color: var(--wp-sys-text-primary);
    border-radius: calc(var(--wp-screen-radius, 0) * 1px);
    transform: translateX(calc(var(--wp-screen-x, 0) * 1px)) scale(var(--wp-screen-scale, 1));
    will-change: transform;
    transition: none;
  }

  /* Moving with the finger, the shadow marks the edge over the screen below. */
  .screen[data-moving] {
    box-shadow: var(--wp-elevation-4-shadow);
    -webkit-user-select: none;
    user-select: none;
  }

  /* A preview springs back (and leaves) with a transition. */
  .screen:not([data-previewing], [data-moving]) {
    transition: transform var(--wp-motion-duration-base) var(--wp-motion-easing-standard),
      border-radius var(--wp-motion-duration-base) var(--wp-motion-easing-standard);
  }

  .screen[data-leaving] {
    opacity: 0;
    transform: scale(0.9);
    transition: transform var(--wp-motion-duration-base) var(--wp-motion-easing-exit),
      opacity var(--wp-motion-duration-base) var(--wp-motion-easing-exit);
  }

  /* Above a floating tab bar (`AppShell`), unless the screen runs on under
     it: then its content gets the height the bar covers (`--wp-under-bar`).
     Screens inside this one start from nothing. */
  .screen {
    padding-block-end: var(--wp-bar-overlap, 0px);
  }

  .screen[data-under-bar] {
    padding-block-end: 0;
    --wp-under-bar: var(--wp-bar-overlap, 0px);
  }

  .body {
    --wp-bar-overlap: 0px;
  }

  /* No bar to pad for the top inset: the screen does. */
  .screen:not([data-bar]) {
    padding-block-start: var(--wp-inset-top, env(safe-area-inset-top, 0px));
  }

  .bar {
    position: relative;
    z-index: 2;
    flex: none;
  }

  .body {
    position: relative;
    z-index: 0;
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    outline: none;
    padding-inline-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    padding-inline-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    /* An open keyboard (`watchKeyboardInset`): the content lays out above it
       and a focused field scrolls into view above it, inside this body. */
    padding-block-end: var(--wp-keyboard-inset, 0px);
    scroll-padding-block-end: var(--wp-keyboard-inset, 0px);
    /* The iOS shell sets the keyboard's own duration and curve: no easing of
       its own on top. */
    transition: padding-block-end var(--wp-keyboard-duration, 0s)
      var(--wp-keyboard-easing, ease-out);
  }

  /* The actions under the body (`PinnedFoot`) do not scroll, so they take
     what the body would pad for the keyboard and the home indicator. */
  .screen[data-foot] .body {
    padding-block-end: 0;
    scroll-padding-block-end: 0;
  }

  .foot {
    position: relative;
    z-index: 1;
    flex: none;
    padding-inline-start: var(--wp-inset-start, env(safe-area-inset-left, 0px));
    padding-inline-end: var(--wp-inset-end, env(safe-area-inset-right, 0px));
    padding-block-end: var(--wp-keyboard-inset, 0px);
    background: var(--wp-sys-surface-base);
    border-block-start: 1px solid var(--wp-sys-border-subtle);
    transition: padding-block-end var(--wp-keyboard-duration, 0s)
      var(--wp-keyboard-easing, ease-out);
  }

  .foot[data-safe-bottom] {
    padding-block-end: max(
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)),
      var(--wp-keyboard-inset, 0px)
    );
  }

  /* The keyboard covers the home indicator. */
  .body[data-safe-bottom] {
    padding-block-end: max(
      var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)),
      var(--wp-keyboard-inset, 0px)
    );
  }

  .body:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  /* The strip where a swipe begins. Vertical pans stay with the browser. */
  .edge {
    position: absolute;
    z-index: 1;
    inset-block: 0;
    inset-inline-start: 0;
    inline-size: 20px;
    touch-action: pan-y;
    -webkit-user-select: none;
    user-select: none;
  }

  /* While the screen settles, any press takes it again. */
  .catcher {
    position: absolute;
    z-index: 3;
    inset: 0;
    touch-action: none;
    -webkit-user-select: none;
    user-select: none;
  }

  /* Entrance. */
  .screen[data-enter] {
    animation-duration: var(--wp-motion-duration-slow);
    animation-timing-function: var(--wp-motion-easing-emphasized);
    animation-fill-mode: backwards;
  }

  .screen[data-enter][data-presentation="push"][data-look="ios"] {
    animation-name: enter-slide;
  }

  .screen[data-enter][data-presentation="push"][data-look="android"] {
    animation-name: enter-axis;
  }

  .screen[data-enter][data-presentation="push"][data-look="web"],
  .screen[data-enter][data-presentation="fullScreen"] {
    animation-name: enter-fade;
  }

  .screen[data-enter][data-presentation="modal"],
  .screen[data-enter][data-presentation="sheet"] {
    animation-name: enter-up;
  }

  @keyframes enter-slide {
    from {
      transform: translateX(calc(100% * var(--wp-stack-dir, 1)));
    }
  }

  @keyframes enter-axis {
    from {
      opacity: 0;
      transform: translateX(calc(30px * var(--wp-stack-dir, 1)));
    }
  }

  @keyframes enter-fade {
    from {
      opacity: 0;
      transform: translateX(calc(8px * var(--wp-stack-dir, 1)));
    }
  }

  @keyframes enter-up {
    from {
      transform: translateY(100%);
    }
  }
</style>
