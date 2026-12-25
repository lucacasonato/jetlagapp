<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyTeam } from "../storydata-results.ts";
  import CountUp from "./CountUp.svelte";
  import RunEndCard from "./RunEndCard.svelte";

  const { Story } = defineMeta({
    title: "Results/Celebration",
    component: RunEndCard,
    parameters: { status: "beta" },
  });

  const total = Temporal.Duration.from("PT4H41M30S");
</script>

<!-- The title card of every ending. The band slams in unless motion is reduced. -->
<Story name="TitleCards">
  {#snippet template()}
    <Stack gap="400">
      <RunEndCard ending="found" runIndex={1} runCount={3} team={storyTeam().name} />
      <RunEndCard ending="sniped" runIndex={2} runCount={3} team={storyTeam(1).name} />
      <RunEndCard ending="hardOut" runIndex={3} runCount={3} team={storyTeam(2).name} />
      <RunEndCard ending="didNotHide" runIndex={3} runCount={3} team={storyTeam(0).name} />
    </Stack>
  {/snippet}
</Story>

<!-- A total counting up. Longer totals take up to 900 ms. -->
<Story name="CountUp">
  {#snippet template()}
    <CountUp value={total} role="timerXl" />
  {/snippet}
</Story>

<!-- Held at zero until play is on. -->
<Story name="CountUpWaiting">
  {#snippet template()}
    <CountUp value={total} play={false} role="timerXl" />
  {/snippet}
</Story>
