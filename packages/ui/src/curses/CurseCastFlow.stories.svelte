<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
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
