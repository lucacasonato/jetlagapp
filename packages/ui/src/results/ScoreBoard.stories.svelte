<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyStandings } from "../storydata-results.ts";
  import ScoreBoard from "./ScoreBoard.svelte";

  const { Story } = defineMeta({
    title: "Results/ScoreBoard",
    component: ScoreBoard,
    parameters: { status: "beta" },
  });
</script>

<!-- Run 2 is being hidden. A seeker sees its public part only: hiding time, Seventh Seal and awards. -->
<Story name="MidGame">
  {#snippet template()}
    {@const data = storyStandings("midGame")}
    <ScoreBoard standings={data.standings} teams={data.teams} inProgress={data.inProgress} viewer="seeker" />
  {/snippet}
</Story>

<!-- The same board for the hider's side, which also sees the hand bonus of its own run. -->
<Story name="HiderSide">
  {#snippet template()}
    {@const data = storyStandings("midGame")}
    <ScoreBoard standings={data.standings} teams={data.teams} inProgress={data.inProgress} viewer="hider" />
  {/snippet}
</Story>

<!-- The game is over: the winner has the trophy and the word. -->
<Story name="GameEnded">
  {#snippet template()}
    {@const data = storyStandings("ended")}
    <ScoreBoard standings={data.standings} teams={data.teams} gameEnded viewer="seeker" />
  {/snippet}
</Story>

<!-- Two teams tie on the best run: the second run ranks them, and seconds are shown. -->
<Story name="TieBroken">
  {#snippet template()}
    {@const data = storyStandings("tiebreak")}
    <ScoreBoard standings={data.standings} teams={data.teams} gameEnded viewer="seeker" />
  {/snippet}
</Story>

<!-- Equal on both runs: the win is shared. -->
<Story name="SharedWin">
  {#snippet template()}
    {@const data = storyStandings("shared")}
    <ScoreBoard standings={data.standings} teams={data.teams} gameEnded viewer="seeker" />
  {/snippet}
</Story>

<!-- Every board state side by side. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    {@const mid = storyStandings("midGame")}
    {@const done = storyStandings("ended")}
    <Stack gap="800">
      <ScoreBoard standings={mid.standings} teams={mid.teams} inProgress={mid.inProgress} viewer="seeker" />
      <ScoreBoard standings={done.standings} teams={done.teams} gameEnded viewer="seeker" />
    </Stack>
  {/snippet}
</Story>
