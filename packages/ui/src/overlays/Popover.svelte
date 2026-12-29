<!--
  Contextual content anchored to an element (04 §5.3). It is not modal:
  focus moves in when it opens, Escape or a press outside closes it, tabbing
  out of it closes it too, and focus goes back to the anchor. The ring only
  shows when the person got here with the keyboard.

  The title is the popover's heading, drawn once at the top, and its name for
  assistive technology. Do not repeat it in the content.

  In a window narrower than 600 px it becomes a sheet, which is easier to
  reach and read on a phone: the title is then the sheet's heading and the
  sheet has its own close button, so the content needs no cancel of its own.
  `compactBelow` of 0 keeps it anchored on any width.

  `arrow` draws a pointer from the panel to the anchor, kept inside the
  panel's corners. `spotlight` dims the rest of the layer and leaves the
  anchor lit; the dim never takes a press, so what is behind stays reachable.
  Both are for first-run hints (CoachMark).

  A popover keeps clear of the safe areas of its app root.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getThemeContext } from "../context/theme.ts";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { pixels, trackPosition } from "./anchored.ts";
  import { focusables } from "./focus.ts";
  import { findHost } from "./layers.ts";
  import Overlay from "./Overlay.svelte";
  import { type Box, parsePlacement, type Side } from "./position.ts";
  import Sheet from "./Sheet.svelte";

  interface Props {
    open?: boolean;
    /** The element it points at. Usually the button that opened it. */
    anchor: HTMLElement | undefined;
    /** `bottom-start`, `top`, `end` and the like. Start and end follow the text direction. */
    placement?: string;
    title: TextContent;
    children: Snippet;
    onDismiss?: (() => void) | undefined;
    /** Width below which it becomes a sheet. 0 keeps it anchored on any width. */
    compactBelow?: number;
    /** A pointer from the panel to the anchor. */
    arrow?: boolean;
    /** Dim everything but the anchor. */
    spotlight?: boolean;
  }

  let {
    open = $bindable(false),
    anchor,
    placement = "bottom-start",
    title,
    children,
    onDismiss,
    compactBelow = 600,
    arrow = false,
    spotlight = false,
  }: Props = $props();

  const theme = getThemeContext();
  const ids = $props.id();
  const titleId = `${ids}-title`;

  const DISTANCE = 8;
  const CLEARANCE = 8;
  /** The arrow's size and how far it keeps from the corners. */
  const ARROW = 12;
  const CORNER = 20;
  /** Room round the anchor in the spotlight. */
  const LIGHT = 6;
  let compact = $state(false);
  let panel = $state<HTMLElement>();
  let position = $state<{ x: number; y: number; side: Side; room: number }>();
  let aim = $state<Box>();

  // Decide once per opening, from the width of the app root.
  $effect(() => {
    if (!open || !anchor) return;
    compact = findHost(anchor).clientWidth < compactBelow;
  });

  $effect(() => {
    if (!open || compact || !panel || !anchor) return;
    return trackPosition({
      anchor,
      floating: panel,
      placement: parsePlacement(placement),
      rtl: theme.dir === "rtl",
      distance: (arrow ? DISTANCE + ARROW / 2 : DISTANCE) + (spotlight ? LIGHT : 0),
      clearance: CLEARANCE,
      onPosition: (result, target) => {
        position = result;
        aim = target;
      },
    });
  });

  // Where the arrow sits along the panel's edge: under the middle of the
  // anchor, kept off the panel's rounded corners. The edge it sits on is the
  // one facing the anchor.
  const pointer = $derived.by(() => {
    if (!arrow || position === undefined || aim === undefined || !panel) {
      return undefined;
    }
    const vertical = position.side === "top" || position.side === "bottom";
    const span = vertical ? panel.offsetWidth : panel.offsetHeight;
    const centre = vertical
      ? aim.x + aim.width / 2 - position.x
      : aim.y + aim.height / 2 - position.y;
    const offset = Math.min(Math.max(centre, CORNER), Math.max(CORNER, span - CORNER));
    const rtl = theme.dir === "rtl";
    const edge = position.side === "bottom"
      ? "top"
      : position.side === "top"
      ? "bottom"
      : (position.side === "start") !== rtl
      ? "right"
      : "left";
    return { edge, offset };
  });

  function dismiss(): void {
    open = false;
    onDismiss?.();
  }

  // Focus that moves to another app root (a second frame in the gallery) is
  // not the person leaving this popover.
  // A press moves focus too, and WebKit moves it to the page, not to the
  // button pressed: a press is left to the outside-press rule, so a press on
  // the anchor closes the popover once instead of closing and reopening it.
  let pressing = false;
  $effect(() => {
    if (!open) return;
    const down = () => (pressing = true);
    const up = () => (pressing = false);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => {
      pressing = false;
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    };
  });

  function focusout(event: FocusEvent): void {
    if (pressing) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (panel?.contains(next) || anchor?.contains(next)) return;
    if (anchor !== undefined && !findHost(anchor).contains(next)) return;
    dismiss();
  }

  // Tab past either end closes it and focus goes back to the anchor, so the
  // next Tab carries on from the trigger.
  function keydown(event: KeyboardEvent): void {
    if (event.key !== "Tab" || !panel) return;
    const items = focusables(panel);
    const edge = event.shiftKey ? items[0] : items[items.length - 1];
    if (items.length === 0 || document.activeElement === edge) {
      event.preventDefault();
      dismiss();
    }
  }
</script>

{#if compact}
  <Sheet bind:open {title} size="fit" {onDismiss}>{@render children()}</Sheet>
{:else}
  <Overlay
    {open}
    tier="popup"
    onEscape={dismiss}
    onOutsidePress={dismiss}
    inside={() => [anchor]}
  >
    {#snippet content(state)}
      {#if spotlight && aim !== undefined}
        <span
          class="light"
          aria-hidden="true"
          data-state={state.closing ? "closing" : "open"}
          style:--wp-light-x={pixels(aim.x - LIGHT)}
          style:--wp-light-y={pixels(aim.y - LIGHT)}
          style:--wp-light-w={pixels(aim.width + LIGHT * 2)}
          style:--wp-light-h={pixels(aim.height + LIGHT * 2)}
        ></span>
      {/if}
      <!-- Focus leaving the popover closes it. The anchor keeps focus control. -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div
        class="popover"
        bind:this={panel}
        role="dialog"
        aria-labelledby={titleId}
        data-overlay-panel
        data-look={theme.look}
        data-state={state.closing ? "closing" : "open"}
        data-side={position?.side}
        data-placed={position !== undefined}
        data-arrow={pointer?.edge}
        tabindex="-1"
        style:--wp-float-x={position === undefined ? undefined : pixels(position.x)}
        style:--wp-float-y={position === undefined ? undefined : pixels(position.y)}
        style:--wp-arrow-offset={pointer === undefined ? undefined : pixels(pointer.offset)}
        style:--wp-float-room={position === undefined ? undefined : pixels(position.room)}
        onfocusout={focusout}
        onkeydown={keydown}
      >
        <Text msg={title} role="bodyStrong" as="h2" id={titleId} />
        <!-- A list longer than the room scrolls under the title. -->
        <div class="body" data-testid="popover-body">
          {@render children()}
        </div>
      </div>
    {/snippet}
  </Overlay>
{/if}

<style>
  .popover {
    --arrow: 12px;
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-float-x, 0) var(--wp-float-y, 0);
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    box-sizing: border-box;
    max-inline-size: min(22rem, 100%);
    /* Never taller than the room beside the anchor, or the window. */
    max-block-size: var(--wp-float-room, 100%);
    padding: var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-3-shadow);
    outline: none;
    pointer-events: auto;
    animation: popover-in var(--wp-motion-duration-fast) var(--wp-motion-easing-out) both;
  }

  .popover > :global(h2) {
    flex: none;
    margin: 0;
  }

  .body {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    min-block-size: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .popover[data-placed="false"] {
    /* Not visibility: hidden, which would stop it taking focus on open. */
    opacity: 0;
    pointer-events: none;
  }

  .popover[data-state="closing"] {
    animation: popover-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  :global([data-theme="sunlight"]) .popover {
    border: var(--wp-border-frame-chip) solid var(--wp-sys-border-strong);
  }

  .popover[data-look="ios"] {
    border-radius: var(--wp-radius-xl);
  }

  /* The arrow is a square turned on its corner, in the panel's colour, on
     the edge that faces the anchor. */
  .popover[data-arrow]::before {
    content: "";
    position: absolute;
    inline-size: var(--arrow);
    block-size: var(--arrow);
    background: inherit;
    border-radius: 2px;
    rotate: 45deg;
    pointer-events: none;
  }

  .popover[data-arrow="top"]::before {
    inset-block-start: calc(var(--arrow) / -2);
    left: calc(var(--wp-arrow-offset) - var(--arrow) / 2);
  }

  .popover[data-arrow="bottom"]::before {
    inset-block-end: calc(var(--arrow) / -2);
    left: calc(var(--wp-arrow-offset) - var(--arrow) / 2);
  }

  .popover[data-arrow="left"]::before {
    left: calc(var(--arrow) / -2);
    top: calc(var(--wp-arrow-offset) - var(--arrow) / 2);
  }

  .popover[data-arrow="right"]::before {
    right: calc(var(--arrow) / -2);
    top: calc(var(--wp-arrow-offset) - var(--arrow) / 2);
  }

  /* The spotlight: a lit window the size of the anchor, with a very large
     shadow that dims everything else in the layer. It never takes a press. */
  .light {
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-light-x, 0) var(--wp-light-y, 0);
    inline-size: var(--wp-light-w, 0);
    block-size: var(--wp-light-h, 0);
    border-radius: var(--wp-radius-xl);
    box-shadow: 0 0 0 100vmax var(--wp-sys-surface-overlay);
    pointer-events: none;
    animation: popover-in var(--wp-motion-duration-base) var(--wp-motion-easing-out) both;
  }

  .light[data-state="closing"] {
    animation: popover-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  @keyframes popover-in {
    from {
      opacity: 0;
    }
  }

  @keyframes popover-out {
    to {
      opacity: 0;
    }
  }
</style>
