<!--
  One player on the lobby board: avatar, name, and the "Move" menu that is the
  way to move a player without dragging. Internal to LobbyTeamBoard.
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
  const menuName = $derived({
    key: "lobby.board.moveMenu",
    params: { name: messages.resolve(player.name) },
  });
</script>

<li
  class="player"
  draggable={editable}
  data-editable={editable || undefined}
  ondragstart={(event) => {
    event.dataTransfer?.setData("text/plain", player.id);
  }}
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
    gap: var(--wp-space-200);
    min-block-size: var(--wp-size-target-min);
    padding-inline: var(--wp-space-200);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-base);
    list-style: none;
  }

  .player[data-editable] {
    cursor: grab;
  }

  .grip {
    display: inline-flex;
    color: var(--wp-sys-text-secondary);
  }

  .name {
    flex: 1;
    min-inline-size: 0;
  }

  .more {
    display: inline-flex;
  }
</style>
