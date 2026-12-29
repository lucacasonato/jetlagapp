<!--
  The Game tab (03 §2.7, G19): the run first (`run`: its panel, from the
  zone to the timers), then the standings, the players, the runs that have a
  result and the way out of the shell. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import type { Standings } from "@jetlag/rules";
  import {
    Badge,
    Banner,
    Heading,
    List,
    ListItem,
    ScoreBoard,
    type ScoreBoardTeam,
    Stack,
    TeamRoster,
    Text,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { Snippet } from "svelte";
  import type { PlayersView } from "../lib/controllers/players-model.ts";
  import type { SimulationView } from "./game-map.ts";
  import SimulationEntry from "./SimulationEntry.svelte";
  import type { RunListEntry } from "./types.ts";

  interface Props {
    standings: Standings;
    teams: readonly ScoreBoardTeam[];
    gameEnded: boolean;
    runs: readonly RunListEntry[];
    /** The current run's panel, at the top. */
    run?: Snippet | undefined;
    /** The day timers and the pause control, under the run. */
    days?: Snippet | undefined;
    /** Every team and its members. */
    players?: PlayersView | undefined;
    /** Test builds only: the location simulator, for a phone with no keys. */
    simulation?: SimulationView | undefined;
    /** Test builds only: more test tools, under the simulator. */
    testing?: Snippet | undefined;
    takingAnchor?: boolean;
    onTakeAnchor?: (() => void) | undefined;
    /** Requests that wait for this viewer to agree. */
    waiting?: number;
    onOpenCorrections: () => void;
    onOpenRun: (runId: string) => void;
    onExit: () => void;
  }

  const {
    standings,
    teams,
    gameEnded,
    runs,
    run,
    days,
    players,
    simulation,
    testing,
    takingAnchor = false,
    onTakeAnchor,
    waiting = 0,
    onOpenCorrections,
    onOpenRun,
    onExit,
  }: Props = $props();
</script>

<div class="page" data-testid="game-panel">
  <Stack gap="500" padding="400">
    <!-- A request that needs this player's answer comes first (03 §5.13). -->
    {#if waiting > 0}
      <div data-testid="corrections-waiting">
        <Banner
          tone="warning"
          title={ref("game.gamePanel.correctionsWaiting", { count: waiting })}
          actions={[{
            label: ref("game.gamePanel.correctionsReview"),
            variant: "primary",
            onPress: onOpenCorrections,
          }]}
        />
      </div>
    {/if}
    {#if run !== undefined}
      <section class="run" data-testid="run-panel">{@render run()}</section>
    {/if}

    {#if days !== undefined}{@render days()}{/if}

    <Stack gap="200">
      <Heading msg={ref("game.gamePanel.standings")} level={2} />
      <div data-testid="standings">
        <ScoreBoard {standings} {teams} {gameEnded} />
      </div>
    </Stack>


    {#if players !== undefined}
      <TeamRoster {players} {takingAnchor} {onTakeAnchor} />
    {/if}

    {#if simulation !== undefined}
      <SimulationEntry {simulation} extra={testing} />
    {/if}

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

    <div data-testid="corrections-row">
      <List label={ref("game.gamePanel.corrections")}>
        <ListItem
          title={ref("game.gamePanel.corrections")}
          subtitle={ref("game.gamePanel.correctionsHint")}
          chevron
          onPress={onOpenCorrections}
        >
          {#snippet trailing()}
            <Badge count={waiting} tone="accent" />
          {/snippet}
        </ListItem>
      </List>
    </div>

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
