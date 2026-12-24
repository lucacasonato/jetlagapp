<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import PowerupDemo from "./PowerupDemo.svelte";
  import PowerupPlayFlow from "./PowerupPlayFlow.svelte";

  const { Story } = defineMeta({
    title: "Curses/PowerupPlayFlow",
    component: PowerupPlayFlow,
    parameters: { status: "beta" },
  });
</script>

<!-- Veto answers the pending question: one confirmation. -->
<Story name="Veto">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="veto" /></ClockStage>
  {/snippet}
</Story>

<!-- Randomize is the same shape. -->
<Story name="Randomize">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="randomize" /></ClockStage>
  {/snippet}
</Story>

<!-- Discard 2, draw 3: choose the two cards first. -->
<Story name="Discard and draw">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="discardDraw" /></ClockStage>
  {/snippet}
</Story>

<!-- Duplicate: choose the card to copy; the confirmation names it. -->
<Story name="Duplicate">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="duplicate" /></ClockStage>
  {/snippet}
</Story>

<!-- Move: confirm by hold, then the Move window runs as a timer. -->
<Story name="Move">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="move" /></ClockStage>
  {/snippet}
</Story>

<!-- Time Trap: place it on a station (the slot), then confirm. -->
<Story name="Time Trap">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="timeTrap" /></ClockStage>
  {/snippet}
</Story>

<!-- No connection: the play is off and says why. -->
<Story name="Offline">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}><PowerupDemo effect="draw" offline /></ClockStage>
  {/snippet}
</Story>
