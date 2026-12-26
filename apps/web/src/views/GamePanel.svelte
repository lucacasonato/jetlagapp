<!--
  The Game tab (03 §2.7, G19): the standings, the runs that have a result and
  the way out of the shell. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import type { Standings } from "@jetlag/rules";
  import {
    Heading,
    List,
    ListItem,
    ScoreBoard,
    type ScoreBoardTeam,
    Stack,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { RunListEntry } from "./types.ts";

  interface Props {
    standings: Standings;
    teams: readonly ScoreBoardTeam[];
    gameEnded: boolean;
    runs: readonly RunListEntry[];
    onOpenRun: (runId: string) => void;
    onExit: () => void;
  }

  const { standings, teams, gameEnded, runs, onOpenRun, onExit }: Props =
    $props();
</script>

<div class="page" data-testid="game-panel">
  <Stack gap="500" padding="400">
    <Stack gap="200">
      <Heading msg={ref("game.gamePanel.standings")} level={2} />
      <div data-testid="standings">
        <ScoreBoard {standings} {teams} {gameEnded} />
      </div>
    </Stack>

    <Stack gap="200">
      <Heading msg={ref("game.gamePanel.runs")} level={2} />
      {#if runs.length === 0}
        <Text
          msg={ref("game.gamePanel.noRuns")}
          role="body"
          tone="secondary"
        />
      {:else}
        <div data-testid="run-list">
          <List label={ref("game.gamePanel.runs")}>
            {#each runs as run (run.id)}
              <ListItem
                title={ref("game.gamePanel.run", {
                  index: run.index,
                  team: run.team,
                })}
                chevron
                onPress={() => onOpenRun(run.id)}
              >
                {#snippet trailing()}
                  <Text
                    msg={ref("game.score.value", { value: run.total })}
                    role="bodyStrong"
                    numeric
                  />
                {/snippet}
              </ListItem>
            {/each}
          </List>
        </div>
      {/if}
    </Stack>

    <div data-testid="exit-game">
      <List label={ref("game.gamePanel.exit")}>
        <ListItem
          title={ref("game.gamePanel.exit")}
          subtitle={ref("game.gamePanel.exitHint")}
          chevron
          onPress={onExit}
        />
      </List>
    </div>
  </Stack>
</div>

<style>
  .page {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }
</style>
