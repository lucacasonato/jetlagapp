<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Inline from "../foundations/Inline.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "./ClockStage.svelte";
  import TimerChip from "./TimerChip.svelte";

  const { Story } = defineMeta({
    title: "Time/TimerChip",
    component: TimerChip,
    parameters: { status: "beta" },
  });

  const at = (seconds: number) => storyClockStart().add({ seconds });
</script>

<!-- Scrub the clock: the chip changes state like the countdown does. -->
<Story name="Scrub">
  {#snippet template()}
    <ClockStage start={at(0)}>
      <TimerChip kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} />
    </ClockStage>
  {/snippet}
</Story>

<!-- Every state in miniature. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Inline gap="300" wrap>
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(600)} now={at(10)} />
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(300)} now={at(200)} />
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(300)} now={at(250)} />
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(300)} now={at(290)} />
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(300)} now={at(372)} />
        <TimerChip
          kind="curse"
          label={gameMessages.label.curse}
          deadline={at(300)}
          pausedAt={at(100)}
          remainingAtPause={Temporal.Duration.from({ seconds: 200 })}
          pausedReason="rest"
          now={at(500)}
        />
        <TimerChip kind="cooldown" label={gameMessages.label.cooldown} startedAt={at(60)} deadline={at(900)} now={at(0)} />
        <TimerChip kind="answer" label={gameMessages.label.answer} deadline={at(300)} doneAt={at(100)} now={at(200)} />
      </Inline>
    </ClockStage>
  {/snippet}
</Story>
