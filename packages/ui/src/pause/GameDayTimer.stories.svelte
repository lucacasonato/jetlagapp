<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyDay } from "../storydata-cards.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import GameDayTimer from "./GameDayTimer.svelte";

  const { Story } = defineMeta({
    title: "Pause/GameDayTimer",
    component: GameDayTimer,
    parameters: { status: "beta" },
  });
</script>

<!-- 28 minutes before the day ends: the header and the chip, and the hard out. Move the clock with the scrubber. -->
<Story name="Scrub">
  {#snippet template()}
    <ClockStage start={storyDay().start}>
      <Stack gap="400" align="start">
        <GameDayTimer day={storyDay().day} endsAt={storyDay().endsAt} />
        <GameDayTimer day={storyDay().day} endsAt={storyDay().endsAt} variant="chip" />
        <GameDayTimer day={storyDay().day} endsAt={storyDay().endsAt.add({ hours: 2 })} kind="hardOut" variant="chip" />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>
