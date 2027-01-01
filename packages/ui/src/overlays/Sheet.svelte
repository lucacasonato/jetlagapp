<!--
  A bottom sheet that becomes a side panel on wide windows (04 §5.3).

  Detents are the heights it rests at: `peek` (the header only), `fit`
  (the content), `medium`, `large` and `full`. `size` picks the default set.
  A drag on the header or the grabber moves it and settles on the nearest
  detent, a quick flick carries it on, and a drag below the lowest detent
  dismisses it when `dismissible`. The grabber is also a button: Enter,
  Space and the arrow keys step through the detents, so nothing needs a drag.
  A close button is always there when it can be dismissed.

  Kinds:
  - modal (default): a layer with a scrim. The app behind is inert, Tab stays
    inside, Escape closes, focus returns to what opened it.
  - `blocking`: modal and not dismissible, for a decision that has to be made.
    Lowered to the header (a drag or the grabber), it lets the map behind be
    used; a tap on the header raises it again.
  - `persistent`: not modal. It sits over its positioned parent (the map)
    with draggable detents and no scrim, like the in-game status sheet.
    Escape lowers it, or closes it when `dismissible`.

  Wide windows: a side panel at the end edge, no detents. A blocking or
  persistent panel reserves its width on what it is drawn over (the app root,
  or a persistent sheet's parent: `side-panel.ts`), so the content reflows
  beside it. Its header has a "Hide panel" button, which collapses it to a
  slim tab at the edge with the title; the tab brings it back. Collapsed is
  the wide form of peeked: not modal, and Escape on a persistent panel
  collapses it.

  The title names the sheet. `header` holds extra header content (segmented
  controls, for example) that stays visible when peeked.
-->
<script lang="ts">
  import { type Snippet, tick } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Text from "../foundations/Text.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Pressable from "../foundations/Pressable.svelte";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import type { TextContent } from "../msg.ts";
  import {
    defaultDetents,
    type Detent,
    detentHeights,
    type Measures,
    type SheetSize,
    snap,
    stepDetent,
  } from "./detents.ts";
  import { pixels } from "./anchored.ts";
  import Overlay from "./Overlay.svelte";
  import { findHost } from "./layers.ts";
  import { reserveSidePanel } from "./side-panel.ts";

  interface Props {
    open?: boolean;
    title: TextContent;
    size?: SheetSize;
    /** The heights it rests at. Defaults from `size` and the kind. */
    detents?: readonly Detent[] | undefined;
    /** The current detent. */
    detent?: Detent | undefined;
    /** Default: yes for a modal sheet, no for a persistent one. */
    dismissible?: boolean | undefined;
    blocking?: boolean;
    persistent?: boolean;
    header?: Snippet | undefined;
    children: Snippet;
    onDismiss?: (() => void) | undefined;
  }

  let {
    open = $bindable(false),
    title,
    size = "medium",
    detents,
    detent = $bindable(),
    dismissible,
    blocking = false,
    persistent = false,
    header,
    children,
    onDismiss,
  }: Props = $props();

  const theme = getThemeContext();
  const messages = getMessagesContext();
  const uid = $props.id();
  const titleId = `${uid}-title`;

  const canDismiss = $derived(!blocking && (dismissible ?? !persistent));
  const detentList = $derived.by((): readonly Detent[] => {
    const base = detents ?? defaultDetents(size, persistent);
    return blocking && !base.includes("peek") ? ["peek", ...base] : base;
  });

  // Measures of the area, the header and the content. Zero until measured.
  let frame = $state<HTMLElement>();
  let headerEl = $state<HTMLElement>();
  let inner = $state<HTMLElement>();
  let bodyEl = $state<HTMLElement>();
  let roomEl = $state<HTMLElement>();
  /** Measured where it shows; then, a frame later, free to animate. */
  let placed = $state(false);
  let settled = $state(false);
  /** The body scrolls, so it takes focus: keyboard users can scroll it. */
  let scrollable = $state(false);
  const scrolls = $derived(scrollable || !placed);
  let measures = $state<Measures>({ available: 0, header: 0, content: 0 });
  let wide = $state(false);

  /** A side panel from this width, in rem so the font scale moves it. */
  const SIDE_PANEL_REM = 52;

  $effect(() => {
    if (
      !frame || !headerEl || !inner || !bodyEl || !roomEl
    ) {
      return;
    }
    const area = frame;
    const head = headerEl;
    const content = inner;
    const scroller = bodyEl;
    const room = roomEl;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) ||
      16;
    const update = () => {
      measures = {
        available: area.clientHeight,
        header: head.offsetHeight,
        content: head.offsetHeight + content.offsetHeight,
      };
      wide = area.clientWidth / rem >= SIDE_PANEL_REM;
      scrollable = content.offsetHeight + room.offsetHeight > scroller.clientHeight;
    };
    update();
    // The observer reports after layout, so from the layer's place in the
    // app root (the first `update` can run before it has moved there). The
    // panel shows from then on, and moves with transitions a frame later.
    let frameId = 0;
    const observer = new ResizeObserver(() => {
      update();
      if (!placed) {
        placed = true;
        frameId = requestAnimationFrame(() => (settled = true));
      }
    });
    observer.observe(area);
    observer.observe(head);
    observer.observe(content);
    observer.observe(scroller);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frameId);
    };
  });

  const heights = $derived(detentHeights(detentList, measures));
  // A sheet opens at medium if it has it, else at its first detent that is
  // not the collapsed bar.
  const first = $derived(
    detentList.includes("medium")
      ? "medium"
      : detentList.find((entry) => entry !== "peek") ?? detentList[0],
  );
  const at = $derived<Detent>(
    detent !== undefined && detentList.includes(detent)
      ? detent
      : (first ?? "fit"),
  );
  const atTop = $derived(heights[heights.length - 1]?.detent === at);
  const peeked = $derived(at === "peek" && detentList.includes("peek") &&
    (blocking || persistent));
  const modalNow = $derived(!persistent && !(blocking && peeked));
  const side = $derived(wide);
  /** A side panel that keeps its room and can collapse to a tab. */
  const docked = $derived(side && (blocking || persistent));
  const collapsible = $derived(docked && detentList.includes("peek"));
  /** Peeked, on a wide window: the panel is a tab at the edge. */
  const collapsed = $derived(side && peeked);
  let before: Detent | undefined;
  let hideButton = $state<HTMLButtonElement>();
  let tabButton = $state<HTMLButtonElement>();

  // The panel's room on what it is drawn over.
  $effect(() => {
    if (!open || !docked || !frame) return;
    // A persistent panel is drawn over its positioned parent, a modal one
    // over the app root.
    // (`frame` is the measured area inside the frame: go up one.)
    const outer = frame.parentElement ?? frame;
    const host = persistent ? outer.offsetParent : findHost(outer);
    if (host === null) return;
    return reserveSidePanel(host, collapsed ? "collapsed" : "open");
  });

  let live = $state<number>();
  const height = $derived(
    live ?? heights.find((entry) => entry.detent === at)?.height,
  );

  function set(next: Detent): void {
    if (next === "peek" && at !== "peek") before = at;
    detent = next;
  }

  function step(direction: "up" | "down"): void {
    set(stepDetent(heights, at, direction));
  }

  function grabberPress(): void {
    if (atTop) set(heights[0]?.detent ?? at);
    else step("up");
  }

  function grabberKey(event: KeyboardEvent): void {
    if (event.key === "ArrowUp") step("up");
    else if (event.key === "ArrowDown") step("down");
    else return;
    event.preventDefault();
  }

  function dismiss(): void {
    if (!canDismiss) return;
    open = false;
    onDismiss?.();
  }

  /** A tap on the header of a peeked sheet raises it to where it was. */
  function raise(): void {
    set(before !== undefined && before !== "peek" ? before : first ?? at);
  }

  /** Collapses a wide panel to its tab, which takes focus. */
  async function collapse(): Promise<void> {
    set("peek");
    await tick();
    tabButton?.focus();
  }

  /** Brings a collapsed wide panel back, with focus on its hide button. */
  async function expand(): Promise<void> {
    raise();
    await tick();
    hideButton?.focus();
  }

  function escape(): void {
    if (canDismiss) dismiss();
    else if (persistent && collapsible) void collapse();
    else if (persistent && !side) step("down");
  }

  // Dragging. Capture starts after a few pixels, so a plain click still
  // reaches the buttons in the header.
  interface Drag {
    id: number;
    startY: number;
    startHeight: number;
    lastY: number;
    lastTime: number;
    velocity: number;
    captured: boolean;
    /** Started on the grabber, whose own press handles a tap. */
    grabber: boolean;
  }
  let drag: Drag | undefined;
  const DRAG_START = 6;
  const canDrag = $derived(!side && (heights.length > 1 || canDismiss));

  function down(event: PointerEvent): void {
    if (event.button !== 0 || drag !== undefined || !canDrag) return;
    const target = event.target;
    // The buttons in the header take presses. The grabber also starts a drag.
    const grabber = target instanceof Element &&
      target.closest(".grabber") !== null;
    if (
      target instanceof Element && target.closest("button") !== null &&
      !grabber
    ) return;
    drag = {
      id: event.pointerId,
      startY: event.clientY,
      startHeight: height ?? measures.header,
      lastY: event.clientY,
      lastTime: event.timeStamp,
      velocity: 0,
      captured: false,
      grabber,
    };
    // Move and release are heard on the window: a drag leaves the header at once.
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  function stopListening(): void {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
  }

  function move(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const dy = event.clientY - drag.startY;
    if (!drag.captured) {
      if (Math.abs(dy) < DRAG_START) return;
      drag.captured = true;
      headerEl?.setPointerCapture(event.pointerId);
    }
    const elapsed = event.timeStamp - drag.lastTime;
    if (elapsed > 0) drag.velocity = (event.clientY - drag.lastY) / elapsed;
    drag.lastY = event.clientY;
    drag.lastTime = event.timeStamp;
    live = Math.max(0, Math.min(drag.startHeight - dy, measures.available));
  }

  function up(event: PointerEvent): void {
    if (drag === undefined || event.pointerId !== drag.id) return;
    const done = drag;
    drag = undefined;
    const ended = live;
    live = undefined;
    if (!done.captured || ended === undefined) {
      // A tap, not a drag: on a peeked sheet it raises it.
      if (!done.captured && !done.grabber && peeked) raise();
      return;
    }
    const result = snap({
      heights,
      height: ended,
      velocity: done.velocity,
      dismissible: canDismiss,
    });
    if (result.kind === "dismiss") dismiss();
    else set(result.detent);
  }

  function cancel(): void {
    drag = undefined;
    live = undefined;
    stopListening();
  }

  // A sheet that goes away mid-drag leaves nothing listening.
  $effect(() => stopListening);

  function persistentKey(event: KeyboardEvent): void {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      escape();
    }
  }
</script>

{#snippet panel(closing: boolean)}
  <!-- Keys reach the panel from the controls inside it. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    class="panel"
    role={persistent ? "region" : "dialog"}
    aria-modal={persistent ? undefined : modalNow ? "true" : undefined}
    aria-labelledby={titleId}
    data-overlay-panel
    data-look={theme.look}
    data-layout={side ? "side" : "bottom"}
    data-docked={docked || undefined}
    data-detent={at}
    data-placed={placed || undefined}
    data-settled={settled || undefined}
    data-state={closing ? "closing" : "open"}
    data-dragging={live === undefined ? undefined : ""}
    data-persistent={persistent || undefined}
    hidden={collapsed || undefined}
    tabindex="-1"
    style:--wp-sheet-height={height === undefined || side ? undefined : pixels(height)}
    onkeydown={persistent ? persistentKey : undefined}
  >
    <!-- Dragging is the pointer shortcut. The grabber button and the close button do the same. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="header"
      bind:this={headerEl}
      data-draggable={canDrag || undefined}
      onpointerdown={down}
    >
      {#if !side && heights.length > 1}
        <!-- Arrow keys are a shortcut on the grabber button inside. -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <span class="grabber" onkeydown={grabberKey}>
          <Pressable
            label={atTop ? messages.ui.collapseSheet : messages.ui.expandSheet}
            onPress={grabberPress}
            radius="pill"
            hitSlop="none"
          >
            <span class="bar" data-grabber></span>
          </Pressable>
        </span>
      {:else if !side && canDismiss}
        <span class="grabber decoration" aria-hidden="true"><span class="bar"></span></span>
      {/if}
      <div class="title-row">
        <Text msg={title} role="title3" as="h2" id={titleId} />
        <span class="header-actions">
          {#if collapsible}
            <Button
              variant="tertiary"
              icon="ui.chevronRight"
              iconPosition="end"
              label={messages.ui.hidePanel}
              onPress={() => void collapse()}
              bind:element={hideButton}
            />
          {/if}
          {#if canDismiss}
            <IconButton icon="ui.close" label={messages.ui.close} onPress={dismiss} />
          {/if}
        </span>
      </div>
      {@render header?.()}
    </div>
    <!-- A body that scrolls takes focus, so the keyboard can scroll it. Until
      it is measured where it shows, whether it scrolls is not known: it
      counts as scrolling, so it is never a scroll region out of reach. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="body"
      bind:this={bodyEl}
      inert={peeked || undefined}
      role={scrolls ? "group" : undefined}
      aria-labelledby={scrolls ? titleId : undefined}
      tabindex={scrolls ? 0 : undefined}
    >
      <div class="inner" bind:this={inner}>{@render children()}</div>
      <!-- The room under a floating tab bar: scrolled to the end, the last
        content rests above the bar; before that it passes under it. -->
      <div class="room" bind:this={roomEl} aria-hidden="true"></div>
    </div>
  </section>
  {#if collapsed}
    <!-- Collapsed on a wide window: a slim tab at the edge brings the panel back. -->
    <div class="tab" data-look={theme.look} data-state={closing ? "closing" : "open"}>
      <Pressable
        onPress={() => void expand()}
        describedby={`${uid}-show`}
        radius="none"
        hitSlop="none"
        bind:element={tabButton}
      >
        <span class="tab-content">
          <Icon name="nav.back" />
          <span class="tab-title"><Text msg={title} role="headline" /></span>
        </span>
      </Pressable>
      <VisuallyHidden id={`${uid}-show`}><Text msg={messages.ui.showPanel} /></VisuallyHidden>
    </div>
  {/if}
{/snippet}

{#if persistent}
  {#if open}
    <div class="frame" data-persistent>
      <div class="area" bind:this={frame} aria-hidden="true"></div>
      {@render panel(false)}
    </div>
  {/if}
{:else}
  <Overlay
    {open}
    modal={modalNow}
    onEscape={canDismiss ? dismiss : undefined}
    moveFocus={modalNow}
  >
    {#snippet content(state)}
      <!-- The scrim is a pointer shortcut. Escape and the close button are the keyboard way. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div
        class="frame"
        data-scrim={modalNow || undefined}
        data-state={state.closing ? "closing" : "open"}
        onclick={(event) => event.target === event.currentTarget && dismiss()}
      >
        <div class="area" bind:this={frame} aria-hidden="true"></div>
        {@render panel(state.closing)}
      </div>
    {/snippet}
  </Overlay>
{/if}

<style>
  .frame {
    /* The highest a bottom sheet reaches: a gap below the top inset (the
       status bar), never into it. */
    --sheet-top: calc(var(--wp-inset-top, env(safe-area-inset-top, 0px)) + var(--wp-space-300));
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }

  /* What the detents share out: the frame between that top and a floating
     tab bar's room (the panel adds the room back below its detent). */
  .area {
    position: absolute;
    inset-inline: 0;
    inset-block-start: var(--sheet-top);
    inset-block-end: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
    visibility: hidden;
    pointer-events: none;
  }

  .frame[data-scrim] {
    background: var(--wp-sys-surface-overlay);
    pointer-events: auto;
    animation: scrim-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .frame[data-scrim][data-state="closing"] {
    animation: scrim-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  .panel {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    /* A tab bar the shell floats over the page (it sets `--wp-inset-bottom`
       to the bar's room, else it is unset): the surface runs on behind it to
       the bottom edge, and the detent's height is measured above it. Without
       a detent height the sum is invalid and the panel sizes to its content. */
    block-size: calc(var(--wp-sheet-height) + var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px)));
    max-block-size: calc(100% - var(--sheet-top));
    overflow: hidden;
    border-start-start-radius: var(--wp-radius-xl);
    border-start-end-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-4-shadow);
    outline: none;
    pointer-events: auto;
    transition: block-size var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized);
    animation: sheet-in var(--wp-motion-duration-slow) var(--wp-motion-easing-emphasized) both;
  }

  .panel[data-persistent] {
    animation: none;
  }

  /* Until it is measured where it shows, the detents have no true height:
     the panel waits, unseen and with its entrance held at the start, so it
     first shows sliding in from the bottom edge at its height, not as a
     sliver or in the middle of the page and then jumping. */
  .panel:not([data-placed]) {
    /* Not `visibility`: focus still moves into it as it opens. */
    opacity: 0;
    animation-play-state: paused;
  }

  .panel:not([data-settled]) {
    transition: none;
  }

  .panel[data-state="closing"] {
    animation: sheet-out var(--wp-motion-duration-base) var(--wp-motion-easing-exit) both;
  }

  .panel[data-dragging] {
    transition: none;
  }

  :global([data-theme="sunlight"]) .panel {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  /* Wide windows: a side panel at the end edge. */
  .panel[data-layout="side"] {
    inset-inline-start: auto;
    inset-inline-end: 0;
    inset-block: 0;
    block-size: 100%;
    max-block-size: 100%;
    inline-size: min(26rem, 100%);
    border-radius: 0;
    border-start-start-radius: var(--wp-radius-xl);
    border-end-start-radius: var(--wp-radius-xl);
    animation-name: panel-in-side;
  }

  .panel[data-layout="side"][data-state="closing"] {
    animation-name: panel-out-side;
  }

  /* A docked panel is a pane of what it is drawn over and runs from its top
     edge, so its top corner is square: there it meets the bar above the
     content (the role banner in a game), which a rounded corner would cut.
     Its collapsed tab is the same. */
  .panel[data-layout="side"][data-docked] {
    border-start-start-radius: 0;
  }

  .panel[hidden] {
    display: none;
  }

  /* The room a docked side panel reserves on what it is drawn over
     (side-panel.ts): the panel, or its tab when collapsed, sits in it. */
  :global([data-wp-side-panel="open"]) {
    padding-inline-end: 26rem;
  }

  :global([data-wp-side-panel="collapsed"]) {
    padding-inline-end: calc(var(--wp-size-target-min) + var(--wp-space-200));
  }

  /* A collapsed side panel: a slim tab along the end edge, with the title. */
  .tab {
    position: absolute;
    inset-block: 0;
    inset-inline-end: 0;
    display: flex;
    inline-size: calc(var(--wp-size-target-min) + var(--wp-space-200));
    overflow: hidden;
    border-end-start-radius: var(--wp-radius-xl);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
    pointer-events: auto;
    animation: panel-in-side var(--wp-motion-duration-base) var(--wp-motion-easing-emphasized) both;
  }

  .tab:dir(rtl) {
    animation-name: panel-in-side-rtl;
  }

  :global([data-theme="sunlight"]) .tab {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .tab :global(.pressable) {
    flex: 1;
    align-items: flex-start;
    justify-content: center;
  }

  .tab-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--wp-space-300);
    max-block-size: 100%;
    padding-block: var(--wp-space-400);
    overflow: hidden;
  }

  .tab-title {
    min-block-size: 0;
    overflow: hidden;
    writing-mode: vertical-rl;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .panel[data-look="ios"] {
    border-start-start-radius: var(--wp-radius-xl);
    border-start-end-radius: var(--wp-radius-xl);
  }

  .panel[data-look="android"] {
    border-start-start-radius: var(--wp-radius-xl);
    border-start-end-radius: var(--wp-radius-xl);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .header {
    position: relative;
    flex: none;
    padding-inline: var(--wp-space-400);
    padding-block: var(--wp-space-600) var(--wp-space-200);
    touch-action: none;
  }

  .header[data-draggable] {
    cursor: grab;
    user-select: none;
  }

  .panel[data-layout="side"] .header {
    padding-block-start: var(--wp-space-400);
  }

  /* The grabber button is centred on the top edge and overlaps the padding. */
  .grabber {
    position: absolute;
    inset-block-start: 0;
    inset-inline: 0;
    display: flex;
    justify-content: center;
    pointer-events: none;
    --wp-pressable-fg: var(--wp-sys-text-tertiary);
  }

  .grabber :global(.pressable) {
    pointer-events: auto;
    min-block-size: var(--wp-size-target-min);
  }

  .grabber.decoration {
    block-size: var(--wp-space-600);
    align-items: center;
  }

  .bar {
    display: block;
    inline-size: var(--wp-space-1000);
    block-size: var(--wp-space-100);
    margin-block-end: var(--wp-space-600);
    border-radius: var(--wp-radius-pill);
    background: currentColor;
  }

  .decoration .bar {
    margin: 0;
    color: var(--wp-sys-text-tertiary);
  }

  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
  }

  .title-row :global(h2) {
    flex: 1;
    min-inline-size: 0;
  }

  .header-actions {
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-100);
  }

  .body {
    flex: 1;
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .body:focus-visible {
    outline: var(--wp-focus-width) solid var(--wp-sys-focus-ring);
    outline-offset: calc(var(--wp-focus-width) * -1);
  }

  .inner {
    padding-inline: var(--wp-space-400);
    padding-block-end: var(--wp-space-600);
  }

  .room {
    block-size: var(--wp-inset-bottom, env(safe-area-inset-bottom, 0px));
  }

  @keyframes scrim-in {
    from {
      background: transparent;
    }
  }

  @keyframes scrim-out {
    to {
      background: transparent;
    }
  }

  @keyframes sheet-in {
    from {
      transform: translateY(100%);
    }
  }

  @keyframes sheet-out {
    to {
      transform: translateY(100%);
    }
  }

  @keyframes panel-in-side {
    from {
      transform: translateX(100%);
    }
  }

  @keyframes panel-out-side {
    to {
      transform: translateX(100%);
    }
  }

  .panel[data-layout="side"]:dir(rtl) {
    animation-name: panel-in-side-rtl;
  }

  .panel[data-layout="side"][data-state="closing"]:dir(rtl) {
    animation-name: panel-out-side-rtl;
  }

  @keyframes panel-in-side-rtl {
    from {
      transform: translateX(-100%);
    }
  }

  @keyframes panel-out-side-rtl {
    to {
      transform: translateX(-100%);
    }
  }
</style>
