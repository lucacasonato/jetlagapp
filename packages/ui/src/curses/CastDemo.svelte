<!--
  Story harness for CurseCastFlow: a pretend server. The cost is a discard, a
  die, a photo, a note, a die the app rolls at the cast or a photo with a
  clock, by `mode`. A server roll is a fixed 4. A picked photo is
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
  import { storyClockStart } from "../storydata-game.ts";
  import type { CastCost, CastOption } from "./cast.ts";
  import CurseCastFlow from "./CurseCastFlow.svelte";
  import type { EvidenceItem } from "./evidence.ts";

  interface Props {
    mode: "discard" | "dice" | "physical" | "condition" | "note" | "diceDeferred" | "timed";
    withParameters?: boolean;
    /** The server turned the cast down. */
    failed?: boolean;
    /** A timed cost that casts as soon as it is done. */
    immediate?: boolean;
    offline?: boolean;
    startStep?: number;
  }

  const { mode, withParameters = false, failed = false, immediate = false, offline = false, startStep = 0 }: Props = $props();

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
  let deferred = $state(true);
  let startedAt = $state<Temporal.Instant | undefined>(undefined);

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
      : mode === "diceDeferred"
      ? {
        type: "dice",
        result,
        source,
        noEffectOn: [1],
        deferred,
        onReset: () => (deferred = false),
        onRoll: () => {
          result = 4;
          source = "server";
        },
        onEnter: (face) => {
          result = face;
          source = "physical";
        },
      }
      : mode === "note"
      ? { type: "note", lines: [cardMessages.note.check, cardMessages.note.forfeit] }
      : mode === "timed"
      ? {
        type: "physical",
        instruction: cardMessages.instruction.stack,
        requirements: [{ id: "photo", label: cardMessages.requirement.photo, status: "unchecked", needsEvidence: true }],
        items,
        offline,
        timer: {
          label: cardMessages.timer.finish,
          duration: Temporal.Duration.from({ minutes: 15 }),
          startedAt,
          immediate,
          onStart: () => (startedAt = storyClockStart()),
        },
        onPick: (files) => {
          items = [...items, ...files.map((_, index) => ({
            id: `p-${items.length + index}`,
            kind: "photo" as const,
            src: storyPictures().second,
            alt: cardMessages.evidenceAltCar,
            upload: "submitted" as const,
          }))];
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
  failure={failed ? cardMessages.reason.blocking : undefined}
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
