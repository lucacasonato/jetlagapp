<!--
  One player on the lobby board: avatar, name, a drag handle and the "Move"
  menu that is the way to move a player without dragging. Internal to
  LobbyTeamBoard.

  A row is dragged with Pointer Events, so it works the same with a mouse, a
  finger and a pen. A mouse lifts the row when it moves. A finger lifts it on
  the handle as soon as it moves (the handle is the only part that stops the
  page from scrolling), or anywhere on the row after a short hold; a finger
  that moves before the hold is a scroll and the row stays. The lifted row
  follows the pointer with a shadow, the page scrolls when it is near the
  edge, and a light tap is felt on pickup and on drop. Escape puts it back.

  The row only reports: where the pointer is (`onHover`), where it let go
  (`onDrop`), and that it was put back (`onCancel`). The board decides which
  team is there and whether that is a move.
-->
<script lang="ts">
  import { onDestroy } from "svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import { useHaptics } from "../context/haptics.ts";
  import Avatar from "../display/Avatar.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { PlayerView } from "../game/game.ts";
  import Menu from "../overlays/Menu.svelte";
  import { pixels } from "../overlays/anchored.ts";
  import type { MenuItem } from "../overlays/menu.ts";
  import type { Destination } from "./board.ts";
  import {
    edgeScroll,
    LONG_PRESS_MS,
    type PressKind,
    pressKind,
    pressStep,
    scrollParent,
  } from "./drag.ts";

  interface Props {
    player: PlayerView;
    editable: boolean;
    /** Where the player can go, each with the label of the menu item. */
    targets: readonly { readonly to: Destination; readonly item: MenuItem }[];
    onMove: (to: Destination) => void;
    /** The pointer moved while the row is lifted, in viewport pixels. */
    onHover?: ((x: number, y: number) => void) | undefined;
    /** The pointer let go while the row is lifted. */
    onDrop?: ((x: number, y: number) => void) | undefined;
    /** The row was put back without a drop. */
    onCancel?: (() => void) | undefined;
  }

  const { player, editable, targets, onMove, onHover, onDrop, onCancel }: Props = $props();

  const messages = getMessagesContext();
  const haptics = useHaptics();
  let open = $state(false);
  let anchor = $state<HTMLElement>();
  let row = $state<HTMLElement>();
  const menuName = $derived({
    key: "lobby.board.moveMenu",
    params: { name: messages.resolve(player.name) },
  });

  // `lift` is where the lifted row is drawn; `undefined` while it rests.
  let lift = $state<{ dx: number; dy: number } | undefined>(undefined);
  // Not state: read by the touchmove listener and the frame loop.
  let lifted = false;
  let press:
    | {
      id: number;
      kind: PressKind;
      x: number;
      y: number;
      at: number;
      scroll: number;
    }
    | undefined;
  let pointer = { x: 0, y: 0 };
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let scroller: HTMLElement | null = null;

  const scrolled = () => scroller === null ? globalThis.scrollY : scroller.scrollTop;

  function place(): void {
    if (press === undefined) return;
    lift = {
      dx: pointer.x - press.x,
      dy: pointer.y - press.y + (scrolled() - press.scroll),
    };
  }

  function begin(): void {
    if (press === undefined || row === undefined || lifted) return;
    clearTimeout(holdTimer);
    lifted = true;
    scroller = scrollParent(row);
    press.scroll = scrolled();
    place();
    haptics.impact("light");
    globalThis.addEventListener("keydown", key);
    frame = requestAnimationFrame(tick);
  }

  /** While lifted: scroll when the pointer is near the top or bottom edge. */
  function tick(): void {
    if (!lifted) return;
    const view = scroller?.getBoundingClientRect();
    const top = Math.max(0, view?.top ?? 0);
    const bottom = Math.min(globalThis.innerHeight, view?.bottom ?? globalThis.innerHeight);
    const by = edgeScroll(pointer.y, top, bottom);
    if (by !== 0) {
      const before = scrolled();
      if (scroller === null) globalThis.scrollBy(0, by);
      else scroller.scrollTop += by;
      if (scrolled() !== before) {
        place();
        onHover?.(pointer.x, pointer.y);
      }
    }
    frame = requestAnimationFrame(tick);
  }

  function key(event: KeyboardEvent): void {
    if (event.key === "Escape") finish(false);
  }

  /** Ends the press. `drop` says whether the row was let go or put back. */
  function finish(drop: boolean): void {
    const was = lifted;
    clearTimeout(holdTimer);
    cancelAnimationFrame(frame);
    globalThis.removeEventListener("keydown", key);
    if (press !== undefined && row?.hasPointerCapture(press.id)) {
      row.releasePointerCapture(press.id);
    }
    press = undefined;
    lifted = false;
    lift = undefined;
    if (!was) return;
    if (drop) {
      haptics.impact("light");
      onDrop?.(pointer.x, pointer.y);
    } else onCancel?.();
  }

  function down(event: PointerEvent): void {
    if (!editable || press !== undefined || event.button !== 0) return;
    const target = event.target as Element;
    // The menu button is a button: a press on it is a tap.
    if (target.closest("button, [role='menu']") !== null) return;
    const kind = pressKind(event.pointerType, target.closest("[data-handle]") !== null);
    press = {
      id: event.pointerId,
      kind,
      x: event.clientX,
      y: event.clientY,
      at: event.timeStamp,
      scroll: 0,
    };
    pointer = { x: event.clientX, y: event.clientY };
    try {
      row?.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that is gone (or made up by a test) cannot be captured.
    }
    if (kind === "hold") holdTimer = setTimeout(begin, LONG_PRESS_MS);
  }

  function move(event: PointerEvent): void {
    if (press === undefined || event.pointerId !== press.id) return;
    pointer = { x: event.clientX, y: event.clientY };
    if (!lifted) {
      const step = pressStep(
        press.kind,
        Math.hypot(pointer.x - press.x, pointer.y - press.y),
        event.timeStamp - press.at,
      );
      if (step === "cancel") finish(false);
      else if (step === "lift") begin();
      return;
    }
    place();
    onHover?.(pointer.x, pointer.y);
  }

  function up(event: PointerEvent): void {
    if (press === undefined || event.pointerId !== press.id) return;
    pointer = { x: event.clientX, y: event.clientY };
    finish(true);
  }

  // A finger drag scrolls the page unless the touchmove is cancelled, and
  // only a listener that is not passive can cancel it. It is added before any
  // touch starts, because iOS ignores one added in the middle of a gesture.
  $effect(() => {
    const element = row;
    if (element === undefined) return;
    const stop = (event: TouchEvent) => {
      if (lifted && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", stop, { passive: false });
    return () => element.removeEventListener("touchmove", stop);
  });

  onDestroy(() => {
    clearTimeout(holdTimer);
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
    globalThis.removeEventListener?.("keydown", key);
  });
</script>

<li
  bind:this={row}
  class="player"
  data-editable={editable || undefined}
  data-lifted={lift !== undefined || undefined}
  style:--wp-lift-x={lift === undefined ? undefined : pixels(lift.dx)}
  style:--wp-lift-y={lift === undefined ? undefined : pixels(lift.dy)}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={() => finish(false)}
  ondragstart={(event) => {
    // The browser's own drag of the row (or of the selection it made) would
    // end the pointer events of ours with a `pointercancel`.
    if (editable) event.preventDefault();
  }}
  onselectstart={(event) => {
    if (editable) event.preventDefault();
  }}
  oncontextmenu={(event) => {
    // A long press must not open the browser's own menu over the drag.
    if (press !== undefined) event.preventDefault();
  }}
>
  {#if editable}<span class="grip" data-handle aria-hidden="true"><Icon name="game.grip" size="md" /></span>{/if}
  <Avatar name={player.name} src={player.src} size="sm" decorative />
  <span class="name"><Text msg={player.name} role="body" maxLines={1} /></span>
  {#if editable}
    <span bind:this={anchor} class="more">
      <IconButton
        icon="ui.more"
        label={menuName}
        variant="standard"
        onPress={() => (open = !open)}
      />
    </span>
    <Menu
      bind:open
      {anchor}
      label={menuName}
      items={targets.map((target) => target.item)}
      onSelect={(id) => {
        const target = targets.find((t) => t.item.id === id);
        if (target !== undefined) onMove(target.to);
      }}
    />
  {/if}
</li>

<style>
  .player {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
    list-style: none;
  }

  /* A press that rests on the row lifts it, so the row must not select text
     or open the callout of the system. The row itself still scrolls the page:
     only the handle turns `touch-action` off. */
  .player[data-editable] {
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  /* The lifted row: raised over its neighbours with a shadow, where the
     finger is. The margin and padding keep its content where it was. */
  .player[data-lifted] {
    position: relative;
    z-index: 2;
    margin-inline: calc(var(--wp-space-300) * -1);
    padding-inline: var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-3-shadow);
    cursor: grabbing;
    transform: translate(var(--wp-lift-x), var(--wp-lift-y)) scale(1.02);
    will-change: transform;
  }

  /* The handle: a target of its own that does not scroll the page, so that a
     finger on it drags at once. Everywhere else a finger scrolls. */
  .grip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    align-self: stretch;
    min-inline-size: var(--wp-size-target-min);
    margin-inline: calc(var(--wp-space-200) * -1) calc(var(--wp-space-100) * -1);
    color: var(--wp-sys-text-tertiary);
    touch-action: none;
  }

  /* A flex box, so a name in the other direction starts at the start edge,
     next to the avatar, instead of filling the line. */
  .name {
    display: flex;
    flex: 1;
    min-inline-size: 0;
  }

  .more {
    display: inline-flex;
  }
</style>
