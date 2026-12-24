<!--
  Story harness for CurseCastFlow: a pretend server. The cost is a discard, a
  die or a photo, by `mode`. A server roll is a fixed 4. A picked photo is
  accepted at once. Cast closes the sheet, and the count and the steps are
  shown for the tests.
-->
<script lang="ts">
  import { cardMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import type { CardView } from "../cards/cards.ts";
  import type { RollSource } from "../dice/dice.ts";
  import { storyCard, STORY_CARDS, storyCurse, storyPictures } from "../storydata-cards.ts";
  import type { CastCost, CastOption } from "./cast.ts";
  import CurseCastFlow from "./CurseCastFlow.svelte";
  import type { EvidenceItem } from "./evidence.ts";

  interface Props {
    mode: "discard" | "dice" | "physical" | "condition";
    withParameters?: boolean;
    offline?: boolean;
    startStep?: number;
  }

  const { mode, withParameters = false, offline = false, startStep = 0 }: Props = $props();

  const jammed = storyCard(STORY_CARDS.jammedDoor, "M", "curse-1");
  const zoologist = storyCard(STORY_CARDS.zoologist, "M", "curse-2");
  const others: CardView[] = [
    storyCard(STORY_CARDS.bonusBig, "M", "o-0"),
    storyCard(STORY_CARDS.veto, "M", "o-1"),
    storyCard(STORY_CARDS.bonusSmall, "M", "o-2"),
    storyCard(STORY_CARDS.discardMe, "M", "o-me"),
  ];

  const options: CastOption[] = [
    { card: jammed, castable: { ok: true } },
    { card: zoologist, castable: { ok: false, reason: cardMessages.reason.blocking } },
  ];

  // svelte-ignore state_referenced_locally
  let step = $state(startStep);
  let open = $state(true);
  // svelte-ignore state_referenced_locally
  let chosen = $state<string | undefined>(startStep > 0 ? "curse-1" : undefined);
  let discarded = $state<readonly string[]>([]);
  let result = $state<number | null>(null);
  let source = $state<RollSource | undefined>(undefined);
  let items = $state<EvidenceItem[]>([]);
  let optionsSet = $state(false);
  let casts = $state(0);
  let casting = $state(false);

  const cost = $derived<CastCost>(
    mode === "discard"
      ? { type: "discard", constraint: { type: "count", count: 2 }, cards: others, discardMe: "o-me" }
      : mode === "dice"
      ? {
        type: "dice",
        result,
        source,
        noEffectOn: [1],
        onRoll: () => {
          result = 4;
          source = "server";
        },
        onEnter: (face) => {
          result = face;
          source = "physical";
        },
      }
      : mode === "condition"
      ? {
        type: "condition",
        condition: { id: "far", label: cardMessages.requirement.water, status: "fail", computed: { mapVersion: "v12" } },
      }
      : {
        type: "physical",
        instruction: cardMessages.requirement.photo,
        requirements: [{ id: "photo", label: cardMessages.requirement.photo, status: "unchecked", needsEvidence: true }],
        items,
        offline,
        onPick: (files) => {
          items = [...items, ...files.map((_, index) => ({
            id: `p-${items.length + index}`,
            kind: "photo" as const,
            src: storyPictures().second,
            alt: cardMessages.evidenceAltCar,
            upload: "submitted" as const,
          }))];
        },
      },
  );

  const curse = storyCurse(STORY_CARDS.jammedDoor);
</script>

<Stack gap="300" align="start">
  <Button label={cardMessages.action.open} onPress={() => (open = true)} />
  <span data-testid="casts"><Text msg={value(`${casts}:${step}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>

<CurseCastFlow
  bind:open
  bind:chosen
  bind:discarded
  bind:step
  {options}
  {cost}
  {offline}
  {casting}
  parameters={withParameters ? parametersSlot : undefined}
  parametersValid={optionsSet}
  preview={{ name: curse.name, text: curse.text, clarification: curse.clarification, cost: { discardedCount: 2 } }}
  onCast={() => {
    casts += 1;
    casting = false;
    open = false;
  }}
/>

{#snippet parametersSlot()}
  <Stack gap="300" align="start">
    <Text msg={cardMessages.parameters} role="body" />
    <Button label={cardMessages.action.accept} variant="secondary" onPress={() => (optionsSet = true)} />
  </Stack>
{/snippet}
