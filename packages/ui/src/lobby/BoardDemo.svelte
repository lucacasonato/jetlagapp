<!--
  Story harness for LobbyTeamBoard: holds the lists and applies the moves the
  board reports, so the interaction tests can move players and reorder teams.
  "Shuffle" rotates the order by one, so it is the same every time. A removed
  team's players go to the unassigned list.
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

  function removeTeam(teamId: string): void {
    const gone = teams.find((entry) => entry.team.id === teamId);
    if (gone === undefined) return;
    teams = teams.filter((entry) => entry.team.id !== teamId);
    order = order.filter((id) => id !== teamId);
    unassigned = [...unassigned, ...gone.players];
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
  onRemoveTeam={removeTeam}
/>
