<!--
  A short explanation for a control (04 §5.3). Wrap the control and pass the
  `describedby` id it gets to the control:

    <Tooltip content={msg}>
      {#snippet children({ describedby })}
        <Pressable {describedby} label={name}>…</Pressable>
      {/snippet}
    </Tooltip>

  Screen readers always have the text: it is the control's description, in
  the page whether or not the bubble is showing, so the bubble itself is
  hidden from them. The bubble shows on keyboard focus and on hover after a
  short delay, with a mouse or a pen. It never shows for a touch: a finger
  covers the control, and a tap is a choice, not a question. It stays while
  the pointer moves onto it, and Escape closes it (WCAG 1.4.13). It is never
  the only way to reach the information.

  The bubble is drawn in the app root's popup layer, so no container clips
  it, and it keeps inside the safe area. `describe={false}` leaves out the
  hidden description, for a control whose name already says the same.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { getOptionalThemeContext } from "../context/theme.ts";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import Text from "../foundations/Text.svelte";
  import type { TextContent } from "../msg.ts";
  import { pixels, trackPosition } from "./anchored.ts";
  import Overlay from "./Overlay.svelte";
  import { parsePlacement, type Side } from "./position.ts";

  interface Props {
    content: TextContent;
    placement?: string;
    /** Adds the text as the control's description. Off when it is its name. */
    describe?: boolean;
    children: Snippet<[{ describedby: string | undefined }]>;
  }

  const { content, placement = "top", describe = true, children }: Props = $props();

  const theme = getOptionalThemeContext();
  const messages = getMessagesContext();
  const uid = $props.id();
  const descriptionId = `${uid}-description`;

  const HOVER_DELAY = 400;
  const LEAVE_GRACE = 120;
  const DISTANCE = 6;
  const CLEARANCE = 8;

  let anchor = $state<HTMLElement>();
  let bubble = $state<HTMLElement>();
  let visible = $state(false);
  let position = $state<{ x: number; y: number; side: Side }>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function later(ms: number, action: () => void): void {
    clearTimeout(timer);
    timer = setTimeout(action, ms);
  }

  function show(): void {
    clearTimeout(timer);
    visible = true;
  }

  function hide(): void {
    clearTimeout(timer);
    visible = false;
    position = undefined;
  }

  $effect(() => {
    if (!visible || !bubble || !anchor) return;
    return trackPosition({
      anchor,
      floating: bubble,
      placement: parsePlacement(placement),
      rtl: theme?.dir === "rtl",
      distance: DISTANCE,
      clearance: CLEARANCE,
      onPosition: (result) => (position = result),
    });
  });

  $effect(() => () => clearTimeout(timer));

  function pointerenter(event: PointerEvent): void {
    if (event.pointerType === "touch") return;
    later(HOVER_DELAY, show);
  }

  function pointerleave(event: PointerEvent): void {
    if (event.pointerType === "touch") return;
    later(LEAVE_GRACE, hide);
  }

  function pointerdown(event: PointerEvent): void {
    // A press is a choice, not a question. A touch never shows the bubble.
    if (event.pointerType !== "touch") hide();
  }

  // Escape hides the bubble and carries on: whatever the person was closing
  // (a dialog the control is in) closes too.
  function keydown(event: KeyboardEvent): void {
    if (event.key === "Escape") hide();
  }

  function focusin(event: FocusEvent): void {
    // Only keyboard focus. A click that focuses the control stays quiet, and
    // so does focus the app moves itself (an overlay opening on a control).
    if (document.documentElement.getAttribute("data-input") === "pointer") return;
    if (event.target instanceof Element && event.target.matches(":focus-visible")) {
      show();
    }
  }
</script>

<span
  class="anchor"
  bind:this={anchor}
  role="presentation"
  onpointerenter={pointerenter}
  onpointerleave={pointerleave}
  onpointerdown={pointerdown}
  onkeydown={keydown}
  onfocusin={focusin}
  onfocusout={hide}
>
  {@render children({ describedby: describe ? descriptionId : undefined })}
  {#if describe}
    <VisuallyHidden id={descriptionId}>{messages.resolve(content)}</VisuallyHidden>
  {/if}
</span>

{#snippet bubbleContent(state: { closing: boolean })}
    <!-- Hovering the bubble keeps it open. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="bubble"
      bind:this={bubble}
      aria-hidden="true"
      data-look={theme?.look ?? "web"}
      data-state={state.closing ? "closing" : "open"}
      data-placed={position !== undefined}
      onpointerenter={show}
      onpointerleave={() => later(LEAVE_GRACE, hide)}
      style:--wp-float-x={position === undefined ? undefined : pixels(position.x)}
      style:--wp-float-y={position === undefined ? undefined : pixels(position.y)}
    >
      <Text msg={content} role="footnote" tone="inverse" />
    </div>
{/snippet}

<Overlay
  open={visible}
  tier="popup"
  moveFocus={false}
  returnFocus={false}
  onOutsidePress={hide}
  inside={() => [anchor]}
  content={bubbleContent}
/>

<style>
  .anchor {
    border-radius: inherit;
    display: inline-flex;
  }

  .bubble {
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-float-x, 0) var(--wp-float-y, 0);
    box-sizing: border-box;
    max-inline-size: min(18rem, 100%);
    padding: var(--wp-space-100) var(--wp-space-300);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-inverse);
    color: var(--wp-sys-text-inverse);
    pointer-events: auto;
    animation: bubble-in var(--wp-motion-duration-fast) var(--wp-motion-easing-out) both;
  }

  .bubble[data-placed="false"] {
    visibility: hidden;
  }

  .bubble[data-state="closing"] {
    animation: bubble-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  .bubble[data-look="ios"] {
    border-radius: var(--wp-radius-md);
  }

  @keyframes bubble-in {
    from {
      opacity: 0;
    }
  }

  @keyframes bubble-out {
    to {
      opacity: 0;
    }
  }
</style>
