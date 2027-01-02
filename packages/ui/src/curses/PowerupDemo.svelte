<!--
  Story harness for PowerupPlayFlow: a pretend server that accepts every play.
  For Move it answers with the running window. The plays and the chosen cards
  are shown for the tests.
-->
<script lang="ts">
  import { cardMessages, gameMessages, value } from "@jetlag/fixtures/messages";
  import Button from "../actions/Button.svelte";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import type { CardView } from "../cards/cards.ts";
  import { cardArgs, storyCard, STORY_CARDS } from "../storydata-cards.ts";
  import { storyClockStart } from "../storydata-game.ts";
  import { cardDef } from "@jetlag/rules";
  import type { MoveWindowView, PowerupChoice, PowerupEffect } from "./powerup.ts";
  import PickList from "./PickList.svelte";
  import PowerupPlayFlow from "./PowerupPlayFlow.svelte";

  interface Props {
    effect: PowerupEffect;
    offline?: boolean;
  }

  const { effect, offline = false }: Props = $props();

  const CARD_OF: Readonly<Record<PowerupEffect, string>> = {
    veto: STORY_CARDS.veto,
    randomize: STORY_CARDS.randomize,
    draw: STORY_CARDS.drawExpand,
    discardDraw: STORY_CARDS.discardDraw,
    duplicate: STORY_CARDS.duplicate,
    move: STORY_CARDS.move,
    timeTrap: STORY_CARDS.timeTrap,
  };

  // svelte-ignore state_referenced_locally
  const card = storyCard(CARD_OF[effect], "M", "powerup-1");
  const hand: CardView[] = [
    storyCard(STORY_CARDS.bonusBig, "M", "o-0"),
    storyCard(STORY_CARDS.zoologist, "M", "o-1"),
    storyCard(STORY_CARDS.bonusSmall, "M", "o-2"),
  ];

  // svelte-ignore state_referenced_locally
  const choice: PowerupChoice | undefined = effect === "discardDraw"
    ? { constraint: { type: "count", count: 2 }, cards: hand }
    : effect === "duplicate"
    ? { constraint: { type: "count", count: 1 }, cards: hand }
    : undefined;

  const moveWindow = $derived(
    effect === "move" ? (cardArgs(cardDef(STORY_CARDS.move)!, "M")["window"] as Temporal.Duration) : undefined,
  );

  const NAMES = ["Monaco-Ville", "Larvotto", "Fontvieille"];
  const stations = NAMES.map((label, index) => ({ value: `s-${index}`, label }));

  let open = $state(true);
  let chosen = $state<readonly string[]>([]);
  let plays = $state(0);
  let moving = $state<MoveWindowView | undefined>(undefined);

  function play(ids: readonly string[]): void {
    plays += 1;
    chosen = ids;
    if (effect === "move" && moveWindow !== undefined) {
      moving = {
        timer: {
          id: "move",
          kind: "move",
          label: gameMessages.label.move,
          deadline: storyClockStart().add(moveWindow),
        },
      };
    } else {
      open = false;
    }
  }
</script>

<Stack gap="300" align="start">
  <Button label={cardMessages.action.open} onPress={() => (open = true)} />
  <span data-testid="plays"><Text msg={value(`${plays}:${chosen.join(",")}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>

<PowerupPlayFlow
  bind:open
  bind:chosen
  {card}
  {effect}
  {hand}
  {choice}
  {offline}
  {moveWindow}
  {moving}
  target={effect === "veto" || effect === "randomize" ? cardMessages.question : undefined}
  placement={effect === "timeTrap" ? placement : undefined}
  placementValid={chosen.length > 0}
  onPlay={play}
/>

{#snippet placement()}
  <PickList
    label={cardMessages.placement}
    options={stations}
    value={chosen[0]}
    onChange={(station) => (chosen = [station])}
  />
{/snippet}
