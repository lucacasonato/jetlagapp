<!--
  Story harness for CardOrder: the top four cards of a pile. The order is shown
  for the tests.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { STORY_CARDS, storyCard } from "../storydata-cards.ts";
  import CardOrder from "./CardOrder.svelte";

  const cards = [
    storyCard(STORY_CARDS.bonusBig, "M", "c-1"),
    storyCard(STORY_CARDS.veto, "M", "c-2"),
    storyCard(STORY_CARDS.zoologist, "M", "c-3"),
    storyCard(STORY_CARDS.bonusSmall, "M", "c-4"),
  ];

  let order = $state<readonly string[] | undefined>(undefined);
</script>

<Stack gap="300">
  <CardOrder {cards} bind:order />
  <span data-testid="order"><Text msg={value((order ?? cards.map((c) => c.id)).join(","))} role="footnote" tone="secondary" numeric /></span>
</Stack>
