<!--
  Standings across the runs (04 §5.9.11; 01 §7.3). Each team is ranked by its
  best single run, not the sum (D2), with the number of runs played and left.
  A tie is broken by the second-best run and, if that is equal too, the win is
  shared: both are written out, not just ranked. Times show minutes, and
  seconds when the top two are less than a minute apart. At the end of the
  game the winner carries a trophy and the word "Winner".

  The rules rank the teams; this view takes their `standings`. The run that is
  going shows as "in progress" with the public part of its score (hiding time,
  Seventh Seal and awards). The hand bonus reaches a row only when the viewer
  is the hider, whatever the caller passed in.
-->
<script lang="ts">
  import type { Standings } from "@jetlag/rules";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import Tag from "../display/Tag.svelte";
  import EmptyState from "../feedback/EmptyState.svelte";
  import Icon from "../foundations/Icon.svelte";
  import Text from "../foundations/Text.svelte";
  import TeamMark from "../game/TeamMark.svelte";
  import {
    boardTime,
    type InProgressRun,
    type ScoreBoardTeam,
    scoreBoardModel,
    type TimePrecision,
  } from "./results.ts";

  interface Props {
    /** From the rules' `rankTeams` or `standingsOf`. */
    standings: Standings;
    teams: readonly ScoreBoardTeam[];
    /** The game is over: the winner is named. */
    gameEnded?: boolean;
    inProgress?: InProgressRun | undefined;
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    /** Always this precision. Default: minutes, and seconds when the top two are close. */
    precision?: TimePrecision | undefined;
  }

  const { standings, teams, gameEnded = false, inProgress, viewer, precision }: Props = $props();

  const game = getGameContext();
  const uid = $props.id();
  const labelId = `${uid}-label`;
  const who = $derived<ViewerRole>(viewer ?? game?.viewerRole ?? "seeker");
  const model = $derived(scoreBoardModel(standings, teams, { viewer: who, gameEnded, inProgress, precision }));
</script>

{#if model.rows.length === 0}
  <EmptyState title={{ key: "game.scoreBoard.empty" }} />
{:else}
  <section class="board" aria-labelledby={labelId} data-precision={model.precision}>
    <VisuallyHidden as="div">
      <Text id={labelId} msg={{ key: "game.scoreBoard.label" }} role="body" tone="inherit" as="h2" />
    </VisuallyHidden>
    <ol class="rows">
      {#each model.rows as row (row.team.id)}
        <li
          class="row"
          data-winner={row.winner || undefined}
          data-running={row.inProgress !== undefined || undefined}
          data-rank={row.rank}
        >
          <span class="rank">
            <span aria-hidden="true"><Text msg={{ key: "game.scoreBoard.rank", params: { rank: row.rank } }} role="title2" tone="inherit" numeric /></span>
            <VisuallyHidden><Text msg={{ key: "game.scoreBoard.rankSpoken", params: { rank: row.rank } }} role="body" tone="inherit" /></VisuallyHidden>
          </span>

          <span class="team">
            <span class="mark" aria-hidden="true"><TeamMark slot={row.team.slot} /></span>
            <Text msg={row.team.name} role="bodyStrong" tone="inherit" maxLines={2} />
          </span>

          <span class="time">
            {#if row.scored}
              <Text msg={{ key: "game.scoreBoard.best" }} role="caption" tone="secondary" />
              <span aria-hidden="true">
                <Text msg={{ key: "game.score.value", params: { value: boardTime(row.best, model.precision) } }} role="timerM" tone="inherit" numeric />
              </span>
              <VisuallyHidden><Text msg={{ key: "game.score.value.spoken", params: { value: boardTime(row.best, model.precision) } }} role="body" tone="inherit" /></VisuallyHidden>
            {:else}
              <Text msg={{ key: "game.scoreBoard.noResult" }} role="callout" tone="secondary" />
            {/if}
          </span>

          <span class="notes">
            <Text
              msg={{ key: "game.scoreBoard.runs", params: { played: row.runsPlayed, remaining: row.runsRemaining } }}
              role="caption"
              tone="secondary"
            />
            {#if row.winner}
              <Tag
                label={{ key: model.sharedWin ? "game.scoreBoard.sharedWin" : "game.scoreBoard.winner" }}
                tone="neutral"
                icon="game.trophy"
              />
            {/if}
            {#if row.tied}
              <Tag label={{ key: "game.scoreBoard.tied" }} tone="info" icon="ui.info" />
            {/if}
            {#if row.tiebreak && row.second !== undefined}
              <Text
                msg={{ key: "game.scoreBoard.tiebreak", params: { second: boardTime(row.second, model.precision) } }}
                role="caption"
                tone="secondary"
              />
            {/if}
            {#if row.inProgress !== undefined}
              <span class="running">
                <Tag label={{ key: "game.scoreBoard.inProgress" }} tone="accent" icon="time.hourglass" />
                <Text
                  msg={{ key: "game.scoreBoard.soFar", params: { time: boardTime(row.inProgress.soFar, model.precision) } }}
                  role="caption"
                  tone="secondary"
                  numeric
                />
                {#if row.inProgress.handBonus !== undefined}
                  <span class="private">
                    <Icon name="ui.eyeOff" size="sm" />
                    <Text
                      msg={{ key: "game.scoreBoard.inHand", params: { bonus: boardTime(row.inProgress.handBonus, model.precision) } }}
                      role="caption"
                      tone="secondary"
                      numeric
                    />
                  </span>
                {/if}
              </span>
            {/if}
          </span>
        </li>
      {/each}
    </ol>
  </section>
{/if}

<style>
  /* As wide as its container, so the cards line up with what is around them. */
  .board {
    inline-size: 100%;
  }

  .rows {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas:
      "rank team time"
      "rank notes notes";
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-400);
    padding: var(--wp-space-300) var(--wp-space-400);
    /* Rows are filled cards with no border, so a card's edge is the row's
       edge and lines up with the content around the board. */
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
  }

  /* The winner has a neutral frame, drawn inside so nothing moves, and the
     trophy tag says so in words. No green: a team can be green. */
  .row[data-winner] {
    box-shadow: inset 0 0 0 var(--wp-border-frame-card) var(--wp-sys-border-strong);
  }

  /* The run that is going is dashed: not final. The outline is drawn inside,
     so the row is the same size as the others. */
  .row[data-running] {
    outline: var(--wp-border-frame-chip) dashed var(--wp-sys-border-default);
    outline-offset: calc(-1 * var(--wp-border-frame-chip));
    background: transparent;
  }

  .rank {
    grid-area: rank;
    min-inline-size: 1.5em;
    text-align: center;
  }

  .team {
    grid-area: team;
    display: inline-flex;
    align-items: center;
    gap: var(--wp-space-200);
    min-inline-size: 0;
  }

  .mark {
    flex: none;
    display: inline-flex;
  }

  .time {
    grid-area: time;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: end;
  }

  .notes {
    grid-area: notes;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-300);
  }

  .running,
  .private {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-100) var(--wp-space-200);
  }
</style>
