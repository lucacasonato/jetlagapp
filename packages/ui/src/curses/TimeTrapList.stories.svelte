<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import ClockStage from "../time/ClockStage.svelte";
  import { storyClockStart } from "../storydata-game.ts";
  import TimeTrapList from "./TimeTrapList.svelte";
  import TrapDemo from "./TrapDemo.svelte";

  const { Story } = defineMeta({
    title: "Curses/TimeTrapList",
    component: TimeTrapList,
    parameters: { status: "beta" },
  });
</script>

<!-- The hider's traps: two live ones with what they are worth now, and one that was triggered. -->
<Story name="Hider">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><TrapDemo viewer="hider" /></ClockStage>
  {/snippet}
</Story>

<!-- The seekers see the same traps. Their claim says "We passed through". -->
<Story name="Seekers">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><TrapDemo viewer="seeker" /></ClockStage>
  {/snippet}
</Story>

<!-- The claim was sent and waits for the server. -->
<Story name="Sending">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><TrapDemo sending /></ClockStage>
  {/snippet}
</Story>

<!-- The server turned the claim down. -->
<Story name="Refused">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><TrapDemo refused /></ClockStage>
  {/snippet}
</Story>

<!-- A trap that was triggered has no action left. -->
<Story name="Triggered">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><TrapDemo onlyTriggered /></ClockStage>
  {/snippet}
</Story>
