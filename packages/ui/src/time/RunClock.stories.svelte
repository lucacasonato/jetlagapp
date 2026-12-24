<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "./ClockStage.svelte";
  import RunClock from "./RunClock.svelte";

  const { Story } = defineMeta({
    title: "Time/RunClock",
    component: RunClock,
    parameters: { status: "beta" },
  });

  const at = (seconds: number) => storyClockStart().add({ seconds });
  const hour = Temporal.Duration.from({ hours: 1, minutes: 12 });
  const bonus = { inHand: Temporal.Duration.from({ minutes: 18 }) };
</script>

<!-- The hider's clock, running. It adds the time since `runningSince` to what the rules derived. -->
<Story name="Running">
  {#snippet template()}
    <ClockStage start={at(0)}>
      <RunClock state="running" elapsed={hour} runningSince={at(0)} viewer="hider" bonuses={bonus} showProjected />
    </ClockStage>
  {/snippet}
</Story>

<!-- Every state of the hero, for the hider. The visual baseline. -->
<Story name="HeroStates">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Stack gap="400" align="start">
        <RunClock state="notStarted" elapsed={Temporal.Duration.from({ seconds: 0 })} viewer="hider" />
        <RunClock state="running" elapsed={hour} runningSince={at(0)} viewer="hider" bonuses={bonus} />
        <RunClock state="paused" elapsed={hour} pauseReason="move" viewer="hider" bonuses={bonus} />
        <RunClock state="stopped" elapsed={hour} viewer="hider" bonuses={bonus} />
        <RunClock state="running" elapsed={hour} runningSince={at(0)} viewer="hider" doubled />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The compact and seeker variants. The seeker view and every other viewer never show the bonuses, whatever is passed in. -->
<Story name="VariantsAndViewers">
  {#snippet template()}
    <ClockStage start={at(0)} scrub={false}>
      <Stack gap="400" align="start">
        <RunClock variant="compact" state="running" elapsed={hour} runningSince={at(0)} viewer="hider" bonuses={bonus} />
        <RunClock variant="seekerView" state="running" elapsed={hour} runningSince={at(0)} viewer="hider" bonuses={bonus} />
        <RunClock variant="hero" state="running" elapsed={hour} runningSince={at(0)} viewer="seeker" bonuses={bonus} />
        <RunClock variant="compact" state="running" elapsed={hour} runningSince={at(0)} viewer="spectator" bonuses={bonus} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
