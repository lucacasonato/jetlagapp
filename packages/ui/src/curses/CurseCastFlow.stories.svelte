<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import CastDemo from "./CastDemo.svelte";
  import CurseCastFlow from "./CurseCastFlow.svelte";

  const { Story } = defineMeta({
    title: "Curses/CurseCastFlow",
    component: CurseCastFlow,
    parameters: { status: "beta" },
  });
</script>

<!-- Choose a curse (one cannot be cast and says why), discard two cards, review, hold to cast. -->
<Story name="Discard cost">
  {#snippet template()}
    <CastDemo mode="discard" />
  {/snippet}
</Story>

<!-- The cost is a die: a server roll or a physical one. A roll of 1 has no effect. -->
<Story name="Dice cost">
  {#snippet template()}
    <CastDemo mode="dice" startStep={1} />
  {/snippet}
</Story>

<!-- The cost is a photo. Next stays off until the photo is in. -->
<Story name="Physical cost">
  {#snippet template()}
    <CastDemo mode="physical" startStep={1} />
  {/snippet}
</Story>

<!-- A condition the map checks and the hider does not meet. -->
<Story name="Condition cost">
  {#snippet template()}
    <CastDemo mode="condition" startStep={1} />
  {/snippet}
</Story>

<!-- A curse with options adds a step. -->
<Story name="With options">
  {#snippet template()}
    <CastDemo mode="dice" withParameters startStep={1} />
  {/snippet}
</Story>

<!-- No connection: the review step explains and Cast is off. -->
<Story name="Offline">
  {#snippet template()}
    <CastDemo mode="discard" offline startStep={2} />
  {/snippet}
</Story>

<!-- A cost with nothing to pay now: the lines say what the app checks and what it takes. -->
<Story name="Note cost">
  {#snippet template()}
    <CastDemo mode="note" startStep={1} />
  {/snippet}
</Story>

<!-- The app rolls the die when the curse is cast. Roll another way takes the choice back. -->
<Story name="Dice rolled at the cast">
  {#snippet template()}
    <CastDemo mode="diceDeferred" startStep={1} />
  {/snippet}
</Story>

<!-- A cost with a clock: Start first, then the photo while the timer runs. -->
<Story name="Timed physical cost">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <CastDemo mode="timed" startStep={1} />
    </ClockStage>
  {/snippet}
</Story>

<!-- A timed cost that casts as soon as the time is up and cannot be given up. -->
<Story name="Timed cost, cast at once">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <CastDemo mode="timed" immediate startStep={1} />
    </ClockStage>
  {/snippet}
</Story>

<!-- The server turned the cast down: the banner says why and nothing was spent. -->
<Story name="Cast refused">
  {#snippet template()}
    <CastDemo mode="discard" failed startStep={2} />
  {/snippet}
</Story>
