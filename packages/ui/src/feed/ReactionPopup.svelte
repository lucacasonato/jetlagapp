<!--
  The quick reactions on the web (03 §6.2): the pill floats above the message
  whose reaction button was pressed, lined up with its start (or its end, for
  the viewer's own). "+" swaps it for the full picker in a popover, which is a
  sheet in a narrow window.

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
    /** The message it floats over. */
    anchor: HTMLElement | undefined;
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

  const placement = $derived(own ? "top-end" : "top-start");

  $effect(() => {
    if (!open || !panel || !anchor) return;
    return trackPosition({
      anchor,
      floating: panel,
      placement: parsePlacement(placement),
      rtl: theme.dir === "rtl",
      distance: 6,
      clearance: 8,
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
  placement={placement}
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
