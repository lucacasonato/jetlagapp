<!--
  Story harness for the draw animation: a picker that deals again each time
  the button is pressed, so the flip can be watched more than once.
-->
<script lang="ts">
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { STORY_CARDS, storyCard } from "../storydata-cards.ts";
  import type { CardView } from "./cards.ts";
  import DrawKeepPicker from "./DrawKeepPicker.svelte";

  let round = $state(0);
  let selected = $state<readonly string[]>([]);

  function deal(): CardView[] {
    return [
      storyCard(STORY_CARDS.bonusSmall, "M", `f${round}-0`),
      storyCard(STORY_CARDS.veto, "M", `f${round}-1`),
      storyCard(STORY_CARDS.zoologist, "M", `f${round}-2`),
    ];
  }

  const drawn = $derived(deal());
</script>

<Stack gap="400">
  <Button
    label={cardMessages.action.reset}
    variant="secondary"
    onPress={() => {
      round += 1;
      selected = [];
    }}
  />
  {#key round}
    <DrawKeepPicker {drawn} keep={1} handCount={3} handLimit={6} bind:selected onConfirm={() => {}} />
  {/key}
</Stack>
