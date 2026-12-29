<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { storyRest } from "../storydata-cards.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import RestDemo from "./RestDemo.svelte";
  import RestPeriodScreen from "./RestPeriodScreen.svelte";

  const { Story } = defineMeta({
    title: "Pause/RestPeriodScreen",
    component: RestPeriodScreen,
    parameters: { status: "beta" },
  });
</script>

<!-- Day 1 is over: the next start in the room's zone and the viewer's, the saved position and the stopped clocks. Confirm "I'm in position"; the line of the team turns to done. -->
<Story name="Player">
  {#snippet template()}
    <ClockStage start={storyRest().now} scrub={false}>
      <RestDemo />
    </ClockStage>
  {/snippet}
</Story>

<!-- Away from the saved position: the distance is said, and the button asks to confirm anyway. -->
<Story name="Away">
  {#snippet template()}
    <ClockStage start={storyRest().now} scrub={false}>
      <RestDemo position={{ state: "outside", metres: 220 }} />
    </ClockStage>
  {/snippet}
</Story>

<!-- The last scheduled day is over: nothing is scheduled next, so the host starts the day. -->
<Story name="No next day">
  {#snippet template()}
    <ClockStage start={storyRest().now} scrub={false}>
      <RestDemo host noNext />
    </ClockStage>
  {/snippet}
</Story>

<!-- The host can start the day. It lists what it skips and takes a hold. -->
<Story name="Host">
  {#snippet template()}
    <ClockStage start={storyRest().now} scrub={false}>
      <RestDemo host />
    </ClockStage>
  {/snippet}
</Story>
