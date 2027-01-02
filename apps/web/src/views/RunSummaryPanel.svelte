<!--
  The result of one run (03 §5.12, G24): the title card, the score breakdown
  with the total, where the hider was and the timeline. A view: props in,
  callbacks out (V2-17). The score is what this viewer was sent; a seeker sees
  the public part until the run is revealed. A run whose events this device
  does not have shows the server's total alone.
-->
<script lang="ts">
  import type { ProjectedEvent } from "@jetlag/rules";
  import {
    Button,
    Countdown,
    Heading,
    KeyValue,
    RunEndCard,
    RunSummary,
    RunTimeline,
    Stack,
    Text,
    userText,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import MapSlot from "./MapSlot.svelte";
  import type { RunSummaryView } from "./types.ts";

  interface Props {
    summary: RunSummaryView;
    events: readonly ProjectedEvent[];
    /** The run just ended: the card slams and the total counts up. */
    celebrate: boolean;
    /** The game is over, so the way on is the scoreboard. */
    over: boolean;
    onContinue: () => void;
  }

  const { summary, events, celebrate, over, onContinue }: Props = $props();

  const detail = $derived(summary.detail);
</script>

<div class="page" data-testid="run-summary" data-ending={detail?.ending}>
  <Stack gap="500" padding="400">
    {#if detail !== undefined}
      <RunSummary
        ending={detail.ending}
        runIndex={summary.index}
        runCount={summary.count}
        team={userText(summary.team)}
        score={detail.score}
        hand={detail.hand}
        awards={detail.awards}
        pauses={detail.pauses}
        questionsAsked={detail.questionsAsked}
        cursesCast={detail.cursesCast}
        revealed={detail.revealed}
        {celebrate}
      >
        {#snippet spot()}
          <MapSlot />
        {/snippet}
      </RunSummary>

      {#if detail.disputeUntil !== undefined}
        <div class="dispute" data-testid="dispute-window">
          <Countdown
            kind="generic"
            label={ref("game.run.disputeTimer")}
            deadline={detail.disputeUntil}
            size="s"
            showLabel
            compact
            calm
          />
        </div>
      {/if}

      <Stack gap="200">
        <Heading msg={ref("game.run.timeline")} level={2} />
        <RunTimeline {events} revealed={detail.revealed} />
      </Stack>
    {:else}
      <div data-testid="run-total-only">
        <Stack gap="300">
          <RunEndCard
            ending="found"
            runIndex={summary.index}
            runCount={summary.count}
            team={userText(summary.team)}
            animate={false}
          />
          <div class="card">
            <KeyValue
              items={[{
                key: ref("game.runSummary.total"),
                value: ref("game.score.value", { value: summary.total }),
                numeric: true,
              }]}
            />
          </div>
          <Text
            msg={ref("game.run.totalOnly")}
            role="callout"
            tone="secondary"
          />
        </Stack>
      </div>
    {/if}

    <div data-testid="run-continue">
      <Button
        label={ref(over ? "game.run.toScoreboard" : "game.run.continue")}
        fullWidth
        onPress={onContinue}
      />
    </div>
  </Stack>
</div>

<style>
  .card {
    padding: var(--wp-space-200) var(--wp-space-400);
    border-radius: var(--wp-radius-lg);
    background: var(--wp-sys-surface-raised);
  }

  .dispute {
    display: flex;
    justify-content: center;
  }

  .page {
    inline-size: 100%;
    max-inline-size: 40rem;
    margin-inline: auto;
  }
</style>
