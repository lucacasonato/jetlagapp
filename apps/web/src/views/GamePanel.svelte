<!--
  The Game tab (03 §2.7, G19): during a run its panel, the day timers and the
  pause control, then the players, the standings, the pauses and the runs that
  have a result; once the game is over the standings and the runs come first.
  The corrections and the way out of the shell close it. A view: props in,
  callbacks out (V2-17).
-->
<script lang="ts">
  import type { Standings } from "@jetlag/rules";
  import {
    Badge,
    Banner,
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
  import GameSection from "./GameSection.svelte";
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
    /** The log of pauses. */
    pauses?: Snippet | undefined;
    /** The Time Traps and the hider's secrets of the expansion curses. */
    expansion?: Snippet | undefined;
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
    pauses,
    expansion,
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

{#snippet standingsSection()}
  <GameSection title={ref("game.gamePanel.standings")}>
    <div data-testid="standings">
      <ScoreBoard {standings} {teams} {gameEnded} />
    </div>
  </GameSection>
{/snippet}

{#snippet playersSection()}
  {#if players !== undefined}
    <TeamRoster {players} {takingAnchor} {onTakeAnchor} />
  {/if}
{/snippet}

{#snippet runsSection()}
  <GameSection title={ref("game.gamePanel.runs")}>
    {#if runs.length === 0}
      <Text msg={ref("game.gamePanel.noRuns")} role="body" tone="secondary" />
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
  </GameSection>
{/snippet}

<!--
  One column with one width and one gap between sections, in the order of what
  the player needs. A run's status and actions come first while it is on, the
  result once the game is over. The corrections and the way out close the page.
-->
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

    {#if gameEnded}
      {@render standingsSection()}
      {@render runsSection()}
      {@render playersSection()}
      {#if pauses !== undefined}{@render pauses()}{/if}
    {:else}
      {#if run !== undefined}
        <section class="run" data-testid="run-panel">{@render run()}</section>
      {/if}
      {#if expansion !== undefined}{@render expansion()}{/if}
      {#if days !== undefined}{@render days()}{/if}
      {@render playersSection()}
      {@render standingsSection()}
      {#if pauses !== undefined}{@render pauses()}{/if}
      {@render runsSection()}
    {/if}

    {#if simulation !== undefined}
      <SimulationEntry {simulation} extra={testing} />
    {/if}

    <Stack gap="200">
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
  </Stack>
</div>

<style>
  .page {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }
</style>
