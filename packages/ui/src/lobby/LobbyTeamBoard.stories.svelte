<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { storyBoard } from "../storydata-game.ts";
  import BoardDemo from "./BoardDemo.svelte";
  import LobbyTeamBoard from "./LobbyTeamBoard.svelte";

  const { Story } = defineMeta({
    title: "Lobby/LobbyTeamBoard",
    component: LobbyTeamBoard,
    parameters: { status: "beta" },
  });
</script>

<!-- Move players with the menu on each row (or drag a row by its handle onto a team; a finger can also hold a row for a moment and drag it), the order with the arrows, and remove a team with its "…" menu. -->
<Story name="Interactive">
  {#snippet template()}
    <BoardDemo />
  {/snippet}
</Story>

<!-- Players only watch: no menus, no arrows, no drag. -->
<Story name="ReadOnly">
  {#snippet template()}
    <BoardDemo editable={false} />
  {/snippet}
</Story>

<!-- No hiding order yet, only the teams. -->
<Story name="WithoutOrder">
  {#snippet template()}
    <BoardDemo withOrder={false} />
  {/snippet}
</Story>

<!-- The order is being drawn, and a team with nobody in it. -->
<Story name="ShufflingAndEmpty">
  {#snippet template()}
    {@const board = storyBoard({ teamSizes: [2, 0, 3], unassigned: 0 })}
    <LobbyTeamBoard
      teams={board.teams}
      unassigned={board.unassigned}
      editable
      hidingOrder={board.teams.map((entry) => entry.team.id)}
      shuffling
      onShuffle={() => {}}
      onReorder={() => {}}
      onMove={() => {}}
    />
  {/snippet}
</Story>
