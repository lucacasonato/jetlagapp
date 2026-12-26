<!--
  The end-of-run results (04 §5.9.11): the title card (FOUND, SNIPED,
  HARD-OUT, DID NOT HIDE), the score breakdown with the total counted up, the
  questions asked and curses cast, and where the hider was, in a slot for the
  map. A rescored run says so plainly, with the old and the new total.

  The rules decide the numbers. This view only shows them: the hider's side
  sees every term, everyone else sees the public part (and the total as "so
  far") until `revealed`. The hiding spot slot is drawn only once the viewer is
  allowed to know it.

  `celebrate` plays the run-end motion (the card slams, the rows cut in, the
  total counts up). `data-celebration` says where it is: `playing`, `done`
  or `off`. Reduced motion shows the final state at once. `onCelebrated` runs
  when the total is on screen.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Banner from "../feedback/Banner.svelte";
  import KeyValue from "../display/KeyValue.svelte";
  import Tag from "../display/Tag.svelte";
  import { getGameContext, type ViewerRole } from "../context/game.ts";
  import { getMessagesContext } from "../context/messages.ts";
  import Heading from "../foundations/Heading.svelte";
  import Text from "../foundations/Text.svelte";
  import type { UserText } from "../msg.ts";
  import type { PauseInterval } from "../time/runclock.ts";
  import RunEndCard from "./RunEndCard.svelte";
  import ScoreBreakdown from "./ScoreBreakdown.svelte";
  import {
    type AwardLine,
    ENDING_KEYS,
    ENDING_NOTE_KEYS,
    type HandLine,
    handHidden,
    type RunEnding,
    scoreTotal,
    type ScoreView,
    totalChange,
    visibleScore,
    wholeSeconds,
  } from "./results.ts";

  interface Props {
    ending: RunEnding;
    /** 1-based. */
    runIndex: number;
    runCount: number;
    team: UserText;
    score: ScoreView;
    /** The score before a correction. Shows the change. */
    previous?: ScoreView | undefined;
    hand?: readonly HandLine[];
    awards?: readonly AwardLine[];
    pauses?: readonly PauseInterval[];
    questionsAsked?: number | undefined;
    cursesCast?: number | undefined;
    /** The dispute window has closed. */
    finalized?: boolean | undefined;
    /** Defaults to the viewer of the game context, and to a seeker without one. */
    viewer?: ViewerRole | undefined;
    revealed?: boolean;
    celebrate?: boolean;
    /** The reveal of the hiding zone and spot (a map). */
    spot?: Snippet | undefined;
    onCelebrated?: (() => void) | undefined;
  }

  const {
    ending,
    runIndex,
    runCount,
    team,
    score,
    previous,
    hand = [],
    awards = [],
    pauses = [],
    questionsAsked,
    cursesCast,
    finalized,
    viewer,
    revealed = false,
    celebrate = false,
    spot,
    onCelebrated,
  }: Props = $props();

  const messages = getMessagesContext();
  const game = getGameContext();

  const who = $derived<ViewerRole>(viewer ?? game?.viewerRole ?? "seeker");
  const seen = $derived(visibleScore(who, revealed, score));
  const before = $derived(previous === undefined ? undefined : visibleScore(who, revealed, previous));
  const partial = $derived(handHidden(seen));
  const total = $derived(wholeSeconds(scoreTotal(seen)));
  const change = $derived(before === undefined ? undefined : totalChange(seen, before));
  const noteKey = $derived(ENDING_NOTE_KEYS[ending]);
  const mayShowSpot = $derived(spot !== undefined && (who === "hider" || revealed));
  const showSpot = $derived(mayShowSpot && ending !== "didNotHide");

  let done = $state(false);
  const phase = $derived(!celebrate ? "off" : done ? "done" : "playing");

  const label = $derived(
    messages.resolve({
      key: ending === "didNotHide"
        ? "game.runSummary.label"
        : partial
        ? "game.runSummary.labelPartial"
        : "game.runSummary.labelTotal",
      params: {
        ending: messages.resolve({ key: ENDING_KEYS[ending] }),
        index: runIndex,
        count: runCount,
        team: messages.resolve(team),
        total,
      },
    }),
  );

  const stats = $derived([
    ...(questionsAsked === undefined ? [] : [{
      key: { key: "game.runSummary.questions" },
      value: { key: "game.runSummary.count", params: { count: questionsAsked } },
      numeric: true,
    }]),
    ...(cursesCast === undefined ? [] : [{
      key: { key: "game.runSummary.curses" },
      value: { key: "game.runSummary.count", params: { count: cursesCast } },
      numeric: true,
    }]),
  ]);

  function celebrated(): void {
    done = true;
    onCelebrated?.();
  }
</script>

{#snippet counts()}
  <KeyValue items={stats} />
{/snippet}

<section class="summary" aria-label={label} data-ending={ending} data-celebration={phase} data-partial={partial || undefined}>
  <RunEndCard {ending} {runIndex} {runCount} {team} animate={celebrate} />

  {#if noteKey !== undefined}
    <Text msg={{ key: noteKey }} role="callout" tone="secondary" as="p" />
  {/if}

  {#if change !== undefined && before !== undefined}
    <Banner
      tone="warning"
      title={{ key: "game.score.corrected.title" }}
      body={{
        key: "game.score.corrected.body",
        params: { direction: change.direction, was: wholeSeconds(scoreTotal(before)), now: total, delta: change.delta },
      }}
    />
  {/if}

  <div class="figures">
    <div class="heading">
      <Heading msg={{ key: partial ? "game.runSummary.totalPartial" : "game.runSummary.total" }} level={2} />
      {#if finalized !== undefined}
        <Tag
          label={{ key: finalized ? "game.score.state.final" : "game.score.state.open" }}
          tone={finalized ? "success" : "info"}
          icon={finalized ? "ui.check" : "time.hourglass"}
        />
      {/if}
      {#if before !== undefined}
        <Tag label={{ key: "game.score.corrected.tag" }} tone="warning" icon="ui.warning" />
      {/if}
    </div>
    <ScoreBreakdown
      {score}
      {previous}
      {hand}
      {awards}
      {pauses}
      viewer={who}
      {revealed}
      {celebrate}
      onCelebrated={celebrated}
      footer={stats.length > 0 ? counts : undefined}
    />
  </div>


  {#if showSpot && spot !== undefined}
    <div class="spot">
      <Heading msg={{ key: "game.runSummary.spot" }} level={3} />
      {@render spot()}
    </div>
  {/if}
</section>

<style>
  .summary {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 36rem;
    color: var(--wp-sys-text-primary);
  }

  .figures,
  .spot {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-200);
  }

  .heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wp-space-200) var(--wp-space-300);
  }
</style>
