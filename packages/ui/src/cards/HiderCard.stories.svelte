<script module lang="ts">
  import { defineMeta } from "@storybook/svelte-vite";
  import { cardMessages } from "@jetlag/fixtures/messages";
  import Counted from "../harness/Counted.svelte";
  import Inline from "../foundations/Inline.svelte";
  import Stack from "../foundations/Stack.svelte";
  import { STORY_CARDS, storyCard } from "../storydata-cards.ts";
  import HiderCard from "./HiderCard.svelte";

  const { Story } = defineMeta({
    title: "Cards/HiderCard",
    component: HiderCard,
    parameters: { status: "beta" },
  });

  const KINDS = [
    STORY_CARDS.bonusBig,
    STORY_CARDS.bonusPercent,
    STORY_CARDS.veto,
    STORY_CARDS.move,
    STORY_CARDS.zoologist,
    STORY_CARDS.jammedDoor,
    STORY_CARDS.nothing,
  ];
</script>

<!-- Every kind in full. Text and values come from the content catalog. The visual baseline. -->
<Story name="Kinds">
  {#snippet template()}
    <Inline gap="400" align="start">
      {#each KINDS as id (id)}
        <HiderCard card={storyCard(id)} density="full" />
      {/each}
    </Inline>
  {/snippet}
</Story>

<!-- The four densities: full, hand, thumb and the list row for large text. -->
<Story name="Densities">
  {#snippet template()}
    <Stack gap="400">
      {#each (["full", "hand", "thumb", "listRow"] as const) as density (density)}
        <Inline gap="300" align="start">
          <HiderCard card={storyCard(STORY_CARDS.bonusBig)} {density} />
          <HiderCard card={storyCard(STORY_CARDS.veto)} {density} />
          <HiderCard card={storyCard(STORY_CARDS.zoologist)} {density} />
        </Inline>
      {/each}
    </Stack>
  {/snippet}
</Story>

<!-- States: face-down, selected, not playable with a reason, playing, played, discarded and a copy. -->
<Story name="States">
  {#snippet template()}
    <Inline gap="400" align="start">
      <HiderCard state="deck" density="hand" />
      <HiderCard card={storyCard(STORY_CARDS.veto)} state="drawn" density="hand" />
      <HiderCard card={storyCard(STORY_CARDS.veto)} state="selected" density="hand" selectable onPress={() => {}} />
      <HiderCard card={storyCard(STORY_CARDS.jammedDoor)} state="notPlayable" density="hand" reason={cardMessages.reason.needsCards} />
      <HiderCard card={storyCard(STORY_CARDS.zoologist)} state="playing" density="hand" />
      <HiderCard card={storyCard(STORY_CARDS.randomize)} state="played" density="hand" />
      <HiderCard card={storyCard(STORY_CARDS.randomize)} state="discarded" density="hand" />
      <HiderCard card={storyCard(STORY_CARDS.duplicate)} state="duplicatedAs" density="hand" copyOf={storyCard(STORY_CARDS.bonusBig).name} />
    </Inline>
  {/snippet}
</Story>

<!-- The time bonus in each game size, with the S/M/L strip. -->
<Story name="Sizes">
  {#snippet template()}
    <Inline gap="400" align="start">
      <HiderCard card={storyCard(STORY_CARDS.bonusBig, "S")} size="small" />
      <HiderCard card={storyCard(STORY_CARDS.bonusBig, "M")} size="medium" />
      <HiderCard card={storyCard(STORY_CARDS.bonusBig, "L")} size="large" />
    </Inline>
  {/snippet}
</Story>

<!-- A card of the expansion carries the small EXP tag. -->
<Story name="Expansion">
  {#snippet template()}
    <Inline gap="400" align="start">
      <HiderCard card={storyCard(STORY_CARDS.timeTrap)} density="full" />
      <HiderCard card={storyCard(STORY_CARDS.oracle)} density="full" />
    </Inline>
  {/snippet}
</Story>

<!-- A card with actions: the press count shows that the action ran. -->
<Story name="Actions">
  {#snippet template()}
    <Counted>
      {#snippet children(press)}
        <HiderCard
          card={storyCard(STORY_CARDS.veto)}
          state="playable"
          actions={[
            { id: "play", label: cardMessages.action.play, variant: "primary", onPress: press },
            { id: "details", label: cardMessages.action.details, variant: "text", onPress: () => {} },
          ]}
        />
      {/snippet}
    </Counted>
  {/snippet}
</Story>
