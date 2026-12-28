<!--
  The quick reactions on the web (03 §6.2): the pill floats beside the top of
  the bubble whose reaction button was pressed, as in Signal (after it, or
  before it for the viewer's own). Where there is no room beside it, it goes
  above the whole message, name and all, so it never covers the text. "+"
  swaps it for the full picker in a popover, which is a sheet in a narrow
  window.

  Not modal: focus moves into the pill, Escape or a press outside closes it,
  and focus goes back to the button that opened it.
-->
<script lang="ts">
  import { getThemeContext } from "../context/theme.ts";
  import { pixels, trackPosition } from "../overlays/anchored.ts";
  import Overlay from "../overlays/Overlay.svelte";
  import Popover from "../overlays/Popover.svelte";
  import { parsePlacement } from "../overlays/position.ts";
  import EmojiPicker from "./EmojiPicker.svelte";
  import ReactionPill from "./ReactionPill.svelte";

  interface Props {
    open?: boolean;
    /** The bubble it floats beside. */
    anchor: HTMLElement | undefined;
    /** The whole message, name included: it floats above it when there is no room beside. */
    frame?: HTMLElement | undefined;
    /** The button that opened it: a press on it is not a press outside. */
    trigger?: HTMLElement | undefined;
    own?: boolean;
    reactions: readonly string[];
    selected?: readonly string[];
    onPick: (emoji: string) => void;
  }

  let {
    open = $bindable(false),
    anchor,
    frame,
    trigger,
    own = false,
    reactions,
    selected = [],
    onPick,
  }: Props = $props();

  const theme = getThemeContext();
  let panel = $state<HTMLElement>();
  let position = $state<{ x: number; y: number }>();
  let picking = $state(false);

  /** Space kept between the pill and the window's edge. */
  const EDGE = 8;
  const GAP = 6;
  let beside = $state(true);
  const placement = $derived(
    beside ? (own ? "start-start" : "end-start") : own ? "top-end" : "top-start",
  );
  /** Beside means after the hover buttons, which stay in reach. */
  const side = $derived(trigger?.parentElement ?? anchor);
  const target = $derived(beside ? side : frame ?? anchor);

  // Beside the bubble if the pill fits between it and the edge of the window.
  $effect(() => {
    if (!open || !panel || !side) return;
    const host = panel.closest<HTMLElement>("[data-wp-layer]") ?? document.documentElement;
    const bubble = side.getBoundingClientRect();
    const area = host.getBoundingClientRect();
    const rtl = theme.dir === "rtl";
    const towardsEnd = own === rtl;
    const room = towardsEnd ? area.right - bubble.right : bubble.left - area.left;
    beside = room >= panel.offsetWidth + GAP + EDGE;
  });

  $effect(() => {
    if (!open || !panel || !target) return;
    return trackPosition({
      anchor: target,
      floating: panel,
      placement: parsePlacement(placement),
      rtl: theme.dir === "rtl",
      distance: GAP,
      clearance: EDGE,
      onPosition: (result) => (position = result),
    });
  });

  $effect(() => {
    if (!open) position = undefined;
  });

  function close(): void {
    open = false;
  }

  function pick(emoji: string): void {
    open = false;
    picking = false;
    onPick(emoji);
  }

  function more(): void {
    open = false;
    picking = true;
  }
</script>

<Overlay {open} tier="popup" onEscape={close} onOutsidePress={close} inside={() => [anchor, trigger]}>
  {#snippet content(state)}
    <div
      class="float"
      bind:this={panel}
      data-overlay-panel
      data-state={state.closing ? "closing" : "open"}
      data-placed={position !== undefined}
      tabindex="-1"
      style:--wp-float-x={position === undefined ? undefined : pixels(position.x)}
      style:--wp-float-y={position === undefined ? undefined : pixels(position.y)}
      style:--pill-origin={own ? "100% 100%" : "0% 100%"}
    >
      <ReactionPill emoji={reactions} {selected} onPick={pick} onMore={more} initialFocus />
    </div>
  {/snippet}
</Overlay>

<Popover
  bind:open={picking}
  {anchor}
  placement={own ? "top-end" : "top-start"}
  title={{ key: "feed.reaction.pickerTitle" }}
>
  <EmojiPicker {selected} onPick={pick} layout="popover" />
</Popover>

<style>
  .float {
    position: absolute;
    inset-block-start: 0;
    left: 0;
    translate: var(--wp-float-x, 0) var(--wp-float-y, 0);
    outline: none;
    pointer-events: auto;
  }

  .float[data-placed="false"] {
    opacity: 0;
    pointer-events: none;
  }

  .float[data-state="closing"] {
    animation: float-out var(--wp-motion-duration-fast) var(--wp-motion-easing-exit) both;
  }

  @keyframes float-out {
    to {
      opacity: 0;
    }
  }
</style>
