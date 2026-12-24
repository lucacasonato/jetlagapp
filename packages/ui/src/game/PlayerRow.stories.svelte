<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import List from "../containers/List.svelte";
  import { storyPlayers } from "../storydata-game.ts";
  import PlayerRow from "./PlayerRow.svelte";

  const { Story } = defineMeta({
    title: "Game/PlayerRow",
    component: PlayerRow,
    parameters: { status: "beta" },
  });
</script>

<!-- The states a player can be in. Every tag has an icon and a word. The visual baseline. -->
<Story name="Matrix">
  {#snippet template()}
    {@const players = storyPlayers(7)}
    <List>
      <PlayerRow player={players[0]!} host you owner ready locationSharing="on" />
      <PlayerRow player={players[1]!} owner ready={false} locationSharing="off" />
      <PlayerRow player={players[2]!} ready />
      <PlayerRow player={players[3]!} offline ready={false} />
      <PlayerRow player={players[4]!} locationSharing="unavailable" />
      <PlayerRow player={players[5]!} onPress={() => {}} owner />
      <PlayerRow player={players[6]!} />
    </List>
  {/snippet}
</Story>
