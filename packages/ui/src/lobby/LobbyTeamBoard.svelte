<!--
  The lobby board (04 §5.4): players arranged into teams, and the order the
  teams hide in. The board is a view. It never changes the lists: every move is
  reported (`onMove`, `onReorder`, `onShuffle`) and the lists it is given next
  are the truth.

  Moving a player has two ways. Dragging a row onto a team works with a mouse
  and with a finger (on the handle, or after a short hold; see BoardPlayer).
  The "Move" menu on every row works with a keyboard, a screen reader and a
  finger, and is always there while the board is `editable`. The hiding order
  has earlier/later buttons per team. A move is announced.

  With `onRemoveTeam`, each team has a "…" menu with "Remove team". The board
  only reports it: the caller decides whether to ask first.
-->
<script lang="ts">
  import { getAnnouncer } from "../a11y/announcer.ts";
  import Button from "../actions/Button.svelte";
  import IconButton from "../actions/IconButton.svelte";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import { flip } from "svelte/animate";
  import { reducedMotion } from "../internal/motion.ts";
  import { getThemeContext } from "../context/theme.ts";
  import type { MenuItem } from "../overlays/menu.ts";
  import Menu from "../overlays/Menu.svelte";
  import TeamMark from "../game/TeamMark.svelte";
  import type { PlayerView, TeamView } from "../game/game.ts";
  import BoardPlayer from "./BoardPlayer.svelte";
  import {
    type BoardTeam,
    type Destination,
    destinations,
    inHidingOrder,
    moveInOrder,
  } from "./board.ts";
  import { hitZone, type Zone } from "./drag.ts";

  interface Props {
    teams: readonly BoardTeam[];
    unassigned: readonly PlayerView[];
    editable?: boolean;
    /** Team ids in hiding order. Without it the list order is the order. */
    hidingOrder?: readonly string[] | undefined;
    /** The order is being drawn: shows that and keeps the buttons still. */
    shuffling?: boolean;
    onMove?: ((playerId: string, to: Destination) => void) | undefined;
    onReorder?: ((order: readonly string[]) => void) | undefined;
    onShuffle?: (() => void) | undefined;
    /** Offers "Remove team" on each team, while `editable`. */
    onRemoveTeam?: ((teamId: string) => void) | undefined;
  }

  const {
    teams,
    unassigned,
    editable = false,
    hidingOrder,
    shuffling = false,
    onMove,
    onReorder,
    onShuffle,
    onRemoveTeam,
  }: Props = $props();

  const messages = getMessagesContext();
  const announcer = getAnnouncer();
  const theme = getThemeContext();

  const ordered = $derived(inHidingOrder(teams, hidingOrder));
  const showOrder = $derived(hidingOrder !== undefined);
  const flipMs = $derived(reducedMotion(theme.motion) ? 0 : 280);
  const uid = $props.id();
  let over = $state<Destination | undefined>(undefined);
  /** The team whose "…" menu is open, and the buttons the menus hang from. */
  let menuFor = $state<string | undefined>(undefined);
  const anchors: Record<string, HTMLElement | undefined> = $state({});
  const teamItems: readonly MenuItem[] = [
    { id: "remove", label: { key: "lobby.board.removeTeam" }, destructive: true },
  ];

  function teamMenuName(team: TeamView) {
    return { key: "lobby.board.teamMenu", params: { name: messages.resolve(team.name) } };
  }

  function targetsFor(from: Destination) {
    return destinations(teams, from).map((to): { to: Destination; item: MenuItem } => {
      const team = to === null ? undefined : teams.find((entry) => entry.team.id === to)?.team;
      return {
        to,
        item: {
          id: to ?? "unassigned",
          label: team === undefined
            ? { key: "lobby.board.moveToUnassigned" }
            : { key: "lobby.board.moveTo", params: { team: messages.resolve(team.name) } },
        },
      };
    });
  }

  function move(player: PlayerView, to: Destination): void {
    const team: TeamView | undefined = to === null ? undefined : teams.find((e) => e.team.id === to)?.team;
    announcer.announce(
      team === undefined
        ? { key: "lobby.board.movedUnassigned", params: { player: messages.resolve(player.name) } }
        : { key: "lobby.board.moved", params: { player: messages.resolve(player.name), team: messages.resolve(team.name) } },
    );
    onMove?.(player.id, to);
  }

  function find(id: string): { player: PlayerView; from: Destination } | undefined {
    const free = unassigned.find((p) => p.id === id);
    if (free !== undefined) return { player: free, from: null };
    for (const entry of teams) {
      const player = entry.players.find((p) => p.id === id);
      if (player !== undefined) return { player, from: entry.team.id };
    }
    return undefined;
  }

  let board = $state<HTMLElement>();

  /** The team (or the unassigned list) under a point, if any. */
  function zoneAt(x: number, y: number): { to: Destination } | undefined {
    if (board === undefined) return undefined;
    // A team has `data-drop` with its id, the unassigned list `data-drop-none`.
    const zones = [...board.querySelectorAll<HTMLElement>("[data-drop], [data-drop-none]")]
      .map((el): Zone => ({
        to: el.dataset["drop"] ?? null,
        rect: el.getBoundingClientRect(),
      }));
    return hitZone(zones, x, y);
  }

  /** A lifted row is over a place that is not the one it came from. */
  function hover(id: string, x: number, y: number): void {
    const from = find(id)?.from;
    const hit = zoneAt(x, y);
    over = hit === undefined || hit.to === from ? undefined : hit.to;
  }

  function drop(id: string, x: number, y: number): void {
    over = undefined;
    const found = find(id);
    const hit = zoneAt(x, y);
    if (found !== undefined && hit !== undefined && found.from !== hit.to) move(found.player, hit.to);
  }

  function shift(id: string, by: -1 | 1): void {
    const ids = ordered.map((entry) => entry.team.id);
    onReorder?.(moveInOrder(ids, id, by));
  }
</script>

<div bind:this={board} class="board" role="group" aria-label={messages.resolve({ key: "lobby.board.label" })} aria-busy={shuffling || undefined}>
  {#if showOrder}
    <div class="order-bar">
      <Heading msg={{ key: "lobby.board.order" }} level={3} />
      {#if editable && onShuffle !== undefined}
        <Button
          label={{ key: "lobby.board.randomise" }}
          variant="tertiary"
          icon="dice.die"
          loading={shuffling}
          onPress={onShuffle}
        />
      {/if}
    </div>
  {/if}
  {#if shuffling}
    <Text msg={{ key: "lobby.board.shuffling" }} role="callout" tone="secondary" as="p" />
  {/if}
  {#if editable}
    <Text msg={{ key: "lobby.board.dragHint" }} role="caption" tone="secondary" as="p" />
  {/if}

  <ol class="teams">
    {#each ordered as entry, index (entry.team.id)}
      <li
        class="team"
        animate:flip={{ duration: flipMs }}
        data-over={over === entry.team.id || undefined}
        data-drop={entry.team.id}
        aria-label={messages.resolve({
          key: "lobby.board.teamRegion",
          params: { name: messages.resolve(entry.team.name), position: index + 1 },
        })}
      >
        <div class="team-head">
          {#if showOrder}
            <span class="position" aria-hidden="true">
              <Text msg={{ key: "lobby.board.orderPosition", params: { position: index + 1 } }} role="timerS" tone="inherit" numeric />
            </span>
          {/if}
          <span class="mark" aria-hidden="true"><TeamMark slot={entry.team.slot} /></span>
          <span class="team-name"><Heading msg={entry.team.name} level={4} /></span>
          {#if showOrder && editable && onReorder !== undefined}
            <span class="shift">
              <IconButton
                icon="game.chevronUp"
                label={{ key: "lobby.board.moveUp", params: { name: messages.resolve(entry.team.name) } }}
                variant="standard"
                disabled={index === 0 || shuffling}
                onPress={() => shift(entry.team.id, -1)}
              />
              <IconButton
                icon="ui.chevronDown"
                label={{ key: "lobby.board.moveDown", params: { name: messages.resolve(entry.team.name) } }}
                variant="standard"
                disabled={index === ordered.length - 1 || shuffling}
                onPress={() => shift(entry.team.id, 1)}
              />
            </span>
          {/if}
          {#if editable && onRemoveTeam !== undefined}
            <span class="more" bind:this={anchors[entry.team.id]}>
              <IconButton
                icon="ui.more"
                label={teamMenuName(entry.team)}
                variant="standard"
                onPress={() => (menuFor = menuFor === entry.team.id ? undefined : entry.team.id)}
              />
            </span>
            <Menu
              bind:open={() => menuFor === entry.team.id, (open) => (menuFor = open ? entry.team.id : undefined)}
              anchor={anchors[entry.team.id]}
              placement="bottom-end"
              label={teamMenuName(entry.team)}
              items={teamItems}
              onSelect={(id) => {
                if (id === "remove") onRemoveTeam(entry.team.id);
              }}
            />
          {/if}
        </div>
        {#if entry.players.length === 0}
          <Text msg={{ key: "lobby.board.teamEmpty" }} role="callout" tone="secondary" as="p" />
        {:else}
          <ul class="players">
            {#each entry.players as player (player.id)}
              <BoardPlayer
                {player}
                {editable}
                targets={targetsFor(entry.team.id)}
                onMove={(to) => move(player, to)}
                onHover={(x, y) => hover(player.id, x, y)}
                onDrop={(x, y) => drop(player.id, x, y)}
                onCancel={() => (over = undefined)}
              />
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ol>

  <section
    class="unassigned"
    data-over={over === null || undefined}
    data-editable={editable || undefined}
    data-drop-none
    aria-labelledby="{uid}-unassigned"
  >
    <Heading msg={{ key: "lobby.board.unassigned" }} level={4} id="{uid}-unassigned" />
    {#if unassigned.length === 0}
      <Text msg={{ key: "lobby.board.unassignedEmpty" }} role="callout" tone="secondary" as="p" />
    {:else}
      <ul class="players">
        {#each unassigned as player (player.id)}
          <BoardPlayer
            {player}
            {editable}
            targets={targetsFor(null)}
            onMove={(to) => move(player, to)}
            onHover={(x, y) => hover(player.id, x, y)}
            onDrop={(x, y) => drop(player.id, x, y)}
            onCancel={() => (over = undefined)}
          />
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .board {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
  }

  .order-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--wp-space-200);
  }

  .teams {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  /* Cards are calm: one hairline, rows divided by hairlines inside. The
     dashed frame of the old board is only shown while something is dragged
     over a card. */
  .team,
  .unassigned {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    padding: var(--wp-space-300);
    /* Cards inside a section: a tonal fill and no frame, as grouped insets
       on iOS and filled cards on Android. The frame is for the drop target. */
    border: var(--wp-border-frame-chip) solid transparent;
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-sunken);
  }

  /* Only an editable board has somewhere to drop, so only it shows the edge. */
  .unassigned[data-editable] {
    border-style: dashed;
    border-color: var(--wp-sys-border-default);
  }

  .team[data-over],
  .unassigned[data-over] {
    border: var(--wp-border-frame-chip) solid var(--wp-accent);
    background: var(--wp-accent-container);
  }

  .team-head {
    display: flex;
    align-items: center;
    gap: var(--wp-space-300);
    min-block-size: var(--wp-size-target-min);
  }

  .position {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-inline-size: var(--wp-size-icon-lg);
    padding-inline: var(--wp-space-100);
    border-radius: var(--wp-radius-sm);
    background: var(--wp-sys-surface-sunken);
    color: var(--wp-sys-text-secondary);
  }

  .mark {
    display: inline-flex;
  }

  .team-name {
    display: flex;
    flex: 1;
    min-inline-size: 0;
  }

  .shift,
  .more {
    display: inline-flex;
  }

  .players {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    border-block-start: 1px solid var(--wp-sys-border-subtle);
  }


</style>
