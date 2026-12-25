<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import Stack from "../foundations/Stack.svelte";
  import PhoneWidth from "../harness/PhoneWidth.svelte";
  import ReducedMotion from "../harness/ReducedMotion.svelte";
  import { storyCard, STORY_CARDS, storyGermanHand } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import ClockStage from "../time/ClockStage.svelte";
  import DrawKeepPicker from "./DrawKeepPicker.svelte";
  import FlipDemo from "./FlipDemo.svelte";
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

<!-- On a phone the cards are a carousel: one full-size card in the middle, the neighbours peeking, dots and a count below. Swipe, use the arrow keys or the dots. -->
<Story name="Phone carousel">
  {#snippet template()}
    <PhoneWidth>
      <PickerDemo keep={1} />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- German text at phone width: the long names and texts stay inside the cards. -->
<Story name="Phone, German" globals={{ look: "ios", locale: "de" }}>
  {#snippet template()}
    <PhoneWidth>
      <DrawKeepPicker drawn={storyGermanHand()} keep={2} handCount={3} handLimit={6} onConfirm={() => {}} />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- Wider than a phone the cards are a wrapping row, with no pager. -->
<Story name="Wide row">
  {#snippet template()}
    <DrawKeepPicker drawn={drawn()} keep={1} layout="grid" handCount={3} handLimit={6} onConfirm={() => {}} />
  {/snippet}
</Story>

<!-- The draw: the cards are dealt from above and turn over one after another. Press the button to deal again. -->
<Story name="Flip">
  {#snippet template()}
    <PhoneWidth>
      <FlipDemo />
    </PhoneWidth>
  {/snippet}
</Story>

<!-- With reduced motion the cards do not move: the back fades into the face. -->
<Story name="Reduced motion">
  {#snippet template()}
    <ReducedMotion>
      <PhoneWidth>
        <FlipDemo />
      </PhoneWidth>
    </ReducedMotion>
  {/snippet}
</Story>

<!-- The list layout is for the largest text sizes. -->
<Story name="Layouts">
  {#snippet template()}
    <Stack gap="800">
      <DrawKeepPicker drawn={drawn()} keep={1} layout="list" handCount={3} handLimit={6} onConfirm={() => {}} />
    </Stack>
  {/snippet}
</Story>
