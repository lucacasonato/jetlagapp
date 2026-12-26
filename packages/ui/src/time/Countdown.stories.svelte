<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { gameMessages } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Inline from "../foundations/Inline.svelte";
  import { storyClockStart, storyHidingPeriod } from "../storydata-game.ts";
  import ClockStage from "./ClockStage.svelte";
  import Countdown from "./Countdown.svelte";
  import { COUNTDOWN_KINDS } from "./countdown.ts";

  const { Story } = defineMeta({
    title: "Time/Countdown",
    component: Countdown,
    parameters: { status: "beta" },
  });

  const at = (seconds: number) => storyClockStart().add({ seconds });
</script>

<!-- A five-minute answer deadline on a fake clock. Move it with the buttons: the state, the words and the announcements follow. -->
<Story name="Scrub">
  {#snippet template()}
    <ClockStage start={at(0)}>
      <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} size="xl" showRing />
    </ClockStage>
  {/snippet}
</Story>

<!-- Every state at a fixed time. The visual baseline. -->
<Story name="States">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Inline gap="400" wrap align="start">
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(600)} now={at(10)} />
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} now={at(200)} />
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} now={at(250)} />
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} now={at(290)} />
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} now={at(372)} />
        <Countdown kind="curse" label={gameMessages.label.curse} startedAt={at(0)} deadline={at(300)} now={at(372)} />
        <Countdown
          kind="answer"
          label={gameMessages.label.answer}
          startedAt={at(0)}
          deadline={at(300)}
          pausedAt={at(120)}
          remainingAtPause={Temporal.Duration.from({ seconds: 180 })}
          pausedReason="game"
          now={at(500)}
        />
        <Countdown kind="hidingPeriod" label={gameMessages.label.hiding} startedAt={at(60)} deadline={at(1860)} now={at(0)} />
        <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} doneAt={at(120)} now={at(200)} />
      </Inline>
    </ClockStage>
  {/snippet}
</Story>

<!-- The sizes, with and without the ring. -->
<Story name="Sizes">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Inline gap="400" wrap align="center">
        <Countdown kind="generic" label={gameMessages.label.move} startedAt={at(0)} deadline={at(600)} now={at(150)} size="xl" showRing />
        <Countdown kind="generic" label={gameMessages.label.move} startedAt={at(0)} deadline={at(600)} now={at(150)} size="l" showRing />
        <Countdown kind="generic" label={gameMessages.label.move} deadline={at(600)} now={at(150)} size="m" />
        <Countdown kind="generic" label={gameMessages.label.move} deadline={at(600)} now={at(150)} size="s" />
        <Countdown kind="generic" label={gameMessages.label.move} deadline={at(600)} now={at(150)} size="chip" />
      </Inline>
    </ClockStage>
  {/snippet}
</Story>

<!-- The pause reasons. A frozen timer shows the server's value whatever the clock says. -->
<Story name="Paused">
  {#snippet template()}
    <ClockStage start={at(500)} steps={[Temporal.Duration.from({ minutes: 1 })]}>
      <Inline gap="400" wrap align="start">
        {#each ["game", "rest", "move", "overdueQuestion"] as const as reason (reason)}
          <Countdown
            kind="answer"
            label={gameMessages.label.answer}
            startedAt={at(0)}
            deadline={at(900)}
            pausedAt={at(300)}
            remainingAtPause={Temporal.Duration.from({ seconds: 600 })}
            pausedReason={reason}
          />
        {/each}
      </Inline>
    </ClockStage>
  {/snippet}
</Story>

<!-- The rules extended the deadline (outage grace). The countdown shows the new deadline and says by how much. Scrub to 4:50, then see it come back to normal. -->
<Story name="Extended">
  {#snippet template()}
    <ClockStage start={at(280)}>
      <Countdown
        kind="answer"
        label={gameMessages.label.answer}
        startedAt={at(0)}
        deadline={at(480)}
        extendedBy={Temporal.Duration.from({ seconds: 180 })}
      />
    </ClockStage>
  {/snippet}
</Story>

<!-- Offline: the numerals keep running from the last known offset, with a mark that says so. A delivery that is still in the outbox shows "Not delivered". -->
<Story name="OfflineAndPending">
  {#snippet template()}
    <ClockStage start={at(240)} online={false} scrub={false}>
      <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} deliveryPending size="l" showRing />
    </ClockStage>
  {/snippet}
</Story>

<!-- The server clock runs ahead of this device: the countdown follows the server. -->
<Story name="ServerOffset">
  {#snippet template()}
    <ClockStage start={at(0)} offset={Temporal.Duration.from({ seconds: 90 })} scrub={false}>
      <Countdown kind="answer" label={gameMessages.label.answer} startedAt={at(0)} deadline={at(300)} />
    </ClockStage>
  {/snippet}
</Story>

<!-- The hiding period of the fixture game (TEST-01), at the time the fixture stopped. -->
<Story name="HidingPeriodFromGame">
  {#snippet template()}
    {@const period = storyHidingPeriod()}
    <ClockStage start={period.now}>
      <Countdown kind="hidingPeriod" label={gameMessages.label.hiding} startedAt={period.startedAt} deadline={period.deadline} size="xl" showRing />
    </ClockStage>
  {/snippet}
</Story>

<!-- Every kind, with its default clock basis. -->
<Story name="Kinds">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Stack gap="300">
        {#each COUNTDOWN_KINDS as kind (kind)}
          <Countdown {kind} label={gameMessages.label.answer} deadline={at(900)} now={at(0)} size="s" />
        {/each}
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- A very long label, shown above the digits, wraps and stays centred. -->
<Story name="LongLabel">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Stack gap="400" align="start">
        <Countdown kind="answer" label={gameMessages.label.long} deadline={at(900)} now={at(0)} showLabel />
        <Countdown
          kind="answer"
          label={gameMessages.label.long}
          startedAt={at(0)}
          deadline={at(300)}
          now={at(250)}
          size="l"
          showRing
          showLabel
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
