<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import { storyCard, STORY_CARDS } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import DrawKeepPicker from "./DrawKeepPicker.svelte";
  import PickerDemo from "./PickerDemo.svelte";

  const { Story } = defineMeta({
    title: "Cards/DrawKeepPicker",
    component: DrawKeepPicker,
    parameters: { status: "beta" },
  });

  const drawn = () => [
    storyCard(STORY_CARDS.bonusSmall, "M", "s-0"),
    storyCard(STORY_CARDS.veto, "M", "s-1"),
    storyCard(STORY_CARDS.zoologist, "M", "s-2"),
  ];
</script>

<!-- Draw 3, keep 1, as the server would run it: pick, confirm. -->
<Story name="Keep one">
  {#snippet template()}
    <PickerDemo keep={1} />
  {/snippet}
</Story>

<!-- Draw 3, keep 2. Confirm stays off until two are chosen. -->
<Story name="Keep two">
  {#snippet template()}
    <PickerDemo keep={2} />
  {/snippet}
</Story>

<!-- Keeping the cards puts the hand over the limit: the next step is play or discard. -->
<Story name="Hand full">
  {#snippet template()}
    <PickerDemo keep={1} handCount={6} />
  {/snippet}
</Story>

<!-- Divine Blessing: keep everything. Nothing to choose. -->
<Story name="Keep all">
  {#snippet template()}
    <PickerDemo mode="keepAll" />
  {/snippet}
</Story>

<!-- The stages: dealing (face-down), choosing, sending, done and a server error. The visual baseline. -->
<Story name="Stages">
  {#snippet template()}
    <ClockStage start={storyClockStart()} scrub={false}>
      <Stack gap="800">
        <DrawKeepPicker drawn={drawn()} keep={1} stage="dealing" handCount={3} handLimit={6} onConfirm={() => {}} />
        <DrawKeepPicker drawn={drawn()} keep={1} stage="choosing" handCount={3} handLimit={6} selected={["s-1"]} onConfirm={() => {}} pickBy={storyClockStart().add({ minutes: 5 })} />
        <DrawKeepPicker drawn={drawn()} keep={1} stage="confirming" handCount={3} handLimit={6} selected={["s-1"]} onConfirm={() => {}} />
        <DrawKeepPicker drawn={drawn()} keep={1} stage="done" handCount={3} handLimit={6} selected={["s-1"]} onConfirm={() => {}} />
        <DrawKeepPicker drawn={drawn()} keep={1} stage="error" handCount={3} handLimit={6} selected={["s-1"]} onConfirm={() => {}} onRetry={() => {}} />
      </Stack>
    </ClockStage>
  {/snippet}
</Story>

<!-- More than five cards scroll and snap; the list layout is for large text. -->
<Story name="Layouts">
  {#snippet template()}
    <Stack gap="800">
      <DrawKeepPicker drawn={drawn()} keep={1} layout="grid" handCount={3} handLimit={6} onConfirm={() => {}} />
      <DrawKeepPicker drawn={drawn()} keep={1} layout="list" handCount={3} handLimit={6} onConfirm={() => {}} />
    </Stack>
  {/snippet}
</Story>
