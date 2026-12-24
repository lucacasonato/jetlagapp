<!--
  Story harness for LobbyTeamBoard: holds the lists and applies the moves the
  board reports, so the interaction tests can move players and reorder teams.
  "Shuffle" rotates the order by one, so it is the same every time.
-->
<script lang="ts">
  import { storyBoard } from "../storydata-game.ts";
  import LobbyTeamBoard from "./LobbyTeamBoard.svelte";
  import type { BoardTeam, Destination } from "./board.ts";
  import type { PlayerView } from "../game/game.ts";

  interface Props {
    editable?: boolean;
    withOrder?: boolean;
  }

  const { editable = true, withOrder = true }: Props = $props();

  const initial = storyBoard();
  let teams = $state<BoardTeam[]>(initial.teams);
  let unassigned = $state<PlayerView[]>(initial.unassigned);
  let order = $state<string[]>(initial.teams.map((entry) => entry.team.id));

  function move(playerId: string, to: Destination): void {
    const all = [...unassigned, ...teams.flatMap((entry) => entry.players)];
    const player = all.find((p) => p.id === playerId);
    if (player === undefined) return;
    unassigned = unassigned.filter((p) => p.id !== playerId);
    teams = teams.map((entry) => ({
      team: entry.team,
      players: [
        ...entry.players.filter((p) => p.id !== playerId),
        ...(entry.team.id === to ? [player] : []),
      ],
    }));
    if (to === null) unassigned = [...unassigned, player];
  }
</script>

<LobbyTeamBoard
  {teams}
  {unassigned}
  {editable}
  hidingOrder={withOrder ? order : undefined}
  onMove={move}
  onReorder={(next) => (order = [...next])}
  onShuffle={() => (order = [...order.slice(1), order[0]!])}
/>
