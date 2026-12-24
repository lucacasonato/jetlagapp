<!--
  Story harness for CardSelectGrid: chooses cards for a cost and shows the
  chosen ids for the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyCard, STORY_CARDS } from "../storydata-cards.ts";
  import type { DiscardConstraint } from "./cards.ts";
  import CardSelectGrid from "./CardSelectGrid.svelte";

  interface Props {
    constraint: DiscardConstraint;
    withDiscardMe?: boolean;
  }

  const { constraint, withDiscardMe = false }: Props = $props();

  // svelte-ignore state_referenced_locally
  const cards = [
    storyCard(STORY_CARDS.bonusSmall, "M", "c-0"),
    storyCard(STORY_CARDS.bonusBig, "M", "c-1"),
    storyCard(STORY_CARDS.veto, "M", "c-2"),
    storyCard(STORY_CARDS.bonusPercent, "M", "c-3"),
    ...(withDiscardMe ? [storyCard(STORY_CARDS.discardMe, "M", "c-me")] : []),
  ];
  let selected = $state<readonly string[]>([]);
</script>

<Stack gap="300">
  <CardSelectGrid
    {cards}
    {constraint}
    bind:selected
    ineligible={constraint.type === "minutes" ? { "c-2": cardMessages.reason.notEligible, "c-3": cardMessages.reason.notEligible } : {}}
    discardMe={withDiscardMe ? "c-me" : undefined}
  />
  <span data-testid="chosen"><Text msg={value(selected.join(","))} role="footnote" tone="secondary" numeric /></span>
</Stack>
