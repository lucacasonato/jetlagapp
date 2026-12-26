<!--
  One player on the lobby board: avatar, name, and the "Move" menu that is the
  way to move a player without dragging. Internal to LobbyTeamBoard.

  A row is dragged with a mouse. The drag picture is a copy of this row only
  (the browser's own picture can take in the rows around it). The grip shows
  only where a mouse can drag; on a touch screen the menu is the way.
-->
<script lang="ts">
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Avatar from "../display/Avatar.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import type { PlayerView } from "../game/game.ts";
  import Menu from "../overlays/Menu.svelte";
  import type { MenuItem } from "../overlays/menu.ts";
  import type { Destination } from "./board.ts";

  interface Props {
    player: PlayerView;
    editable: boolean;
    /** Where the player can go, each with the label of the menu item. */
    targets: readonly { readonly to: Destination; readonly item: MenuItem }[];
    onMove: (to: Destination) => void;
  }

  const { player, editable, targets, onMove }: Props = $props();

  const messages = getMessagesContext();
  let open = $state(false);
  let anchor = $state<HTMLElement>();
  let dragging = $state(false);
  const menuName = $derived({
    key: "lobby.board.moveMenu",
    params: { name: messages.resolve(player.name) },
  });

  /** The picture under the pointer while the row is dragged: this row alone. */
  function dragStart(event: DragEvent): void {
    const transfer = event.dataTransfer;
    const row = event.currentTarget as HTMLElement;
    if (transfer === null) return;
    transfer.setData("text/plain", player.id);
    transfer.effectAllowed = "move";
    const ghost = row.cloneNode(true) as HTMLElement;
    ghost.removeAttribute("draggable");
    ghost.setAttribute("data-ghost", "");
    row.parentElement?.appendChild(ghost);
    const box = row.getBoundingClientRect();
    transfer.setDragImage(ghost, event.clientX - box.left, event.clientY - box.top);
    setTimeout(() => ghost.remove(), 0);
    dragging = true;
  }
</script>

<li
  class="player"
  draggable={editable}
  data-editable={editable || undefined}
  data-dragging={dragging || undefined}
  ondragstart={dragStart}
  ondragend={() => (dragging = false)}
>
  {#if editable}<span class="grip" aria-hidden="true"><Icon name="game.grip" size="md" /></span>{/if}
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

  .player[data-editable] {
    cursor: grab;
  }

  .player[data-dragging] {
    opacity: 0.4;
  }

  /* The picture of a dragged row. */
  .player:global([data-ghost]) {
    position: fixed;
    inset-block-start: -1000px;
    inset-inline-start: 0;
    padding-inline: var(--wp-space-300);
    border: 0;
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    box-shadow: var(--wp-elevation-3-shadow);
    opacity: 1;
  }

  .grip {
    display: none;
    color: var(--wp-sys-text-tertiary);
  }

  /* Only where a mouse can drag. */
  @media (hover: hover) and (pointer: fine) {
    .grip {
      display: inline-flex;
    }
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
