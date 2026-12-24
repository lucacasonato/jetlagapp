<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { dstTransitionDays, fixtureEpochZoned } from "@jetlag/fixtures";
  import Stack from "../foundations/Stack.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "./ClockStage.svelte";
  import ZonedTime from "./ZonedTime.svelte";

  const { Story } = defineMeta({
    title: "Time/ZonedTime",
    component: ZonedTime,
    parameters: { status: "beta" },
  });
</script>

<!-- Game-day start in the room's zone, with the viewer in another zone: two lines. Switch the game time zone in the toolbar. -->
<Story name="Default">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <ZonedTime value={fixtureEpochZoned()} viewerTimeZone="Asia/Tokyo" />
    </ClockStage>
  {/snippet}
</Story>

<!-- Every style, same zone and different zone. The visual baseline. -->
<Story name="Styles">
  {#snippet template()}
    {@const start = fixtureEpochZoned()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="400" align="start">
        <ZonedTime value={start} viewerTimeZone="Europe/Zurich" format="time" />
        <ZonedTime value={start} viewerTimeZone="America/Los_Angeles" format="time" />
        <ZonedTime value={start} viewerTimeZone="Asia/Tokyo" format="date" />
        <ZonedTime value={start} viewerTimeZone="Asia/Tokyo" format="datetime" />
        <ZonedTime value={start} viewerTimeZone="Europe/Zurich" format="datetime" showSecondary="always" />
        <ZonedTime value={start} viewerTimeZone="Asia/Tokyo" format="datetime" showSecondary="never" />
        <ZonedTime value={start.add({ minutes: 45 })} viewerTimeZone="Asia/Tokyo" format="relative" now={storyClockStart()} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- The days the clocks change, and a time that happens twice. -->
<Story name="DaylightSaving">
  {#snippet template()}
    {@const days = dstTransitionDays()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="400" align="start">
        <ZonedTime value={days.springForward} viewerTimeZone="Europe/Zurich" />
        <ZonedTime value={days.fallBack} viewerTimeZone="Europe/Zurich" />
        <ZonedTime
          value={days.fallBack.with({ hour: 2, minute: 30 }, { offset: "prefer" })}
          viewerTimeZone="Europe/Zurich"
        />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
