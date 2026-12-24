<!--
  Story harness for DrawKeepPicker: a pretend server. Confirm sends the pick,
  the stage moves to "confirming" and then, on the second button, to the hand
  step or to done. The kept count is shown for the tests.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyCard, STORY_CARDS } from "../storydata-cards.ts";
  import type { CardView } from "./cards.ts";
  import DrawKeepPicker from "./DrawKeepPicker.svelte";
  import HandTray from "./HandTray.svelte";

  interface Props {
    keep?: number;
    mode?: "normal" | "keepAll" | "searchDeck";
    /** Cards in the hand before the draw. */
    handCount?: number;
    limit?: number;
  }

  const { keep = 1, mode = "normal", handCount = 4, limit = 6 }: Props = $props();

  const drawn: CardView[] = [
    storyCard(STORY_CARDS.bonusSmall, "M", "d-0"),
    storyCard(STORY_CARDS.veto, "M", "d-1"),
    storyCard(STORY_CARDS.zoologist, "M", "d-2"),
  ];

  let stage = $state<"choosing" | "confirming" | "overflow" | "done">("choosing");
  let kept = $state<readonly string[]>([]);
  let selected = $state<readonly string[]>([]);
  // svelte-ignore state_referenced_locally
  let held = $state<CardView[]>(
    Array.from({ length: handCount }, (_, index) => storyCard(STORY_CARDS.bonusBig, "M", `h-${index}`)),
  );

  const hand = $derived<CardView[]>([...held, ...drawn.filter((card) => kept.includes(card.id))]);

  function confirm(ids: readonly string[]): void {
    kept = ids;
    stage = handCount + ids.length > limit ? "overflow" : "done";
  }

  function discard(id: string): void {
    held = held.filter((card) => card.id !== id);
    kept = kept.filter((other) => other !== id);
    if (held.length + kept.length <= limit) stage = "done";
  }
</script>

<Stack gap="400">
  <DrawKeepPicker
    {drawn}
    {keep}
    {mode}
    {stage}
    {handCount}
    handLimit={limit}
    round={{ index: 1, total: 2 }}
    bind:selected
    onConfirm={confirm}
  >
    <HandTray viewer="hider" cards={hand} {limit} layout="list" onDiscard={discard} />
  </DrawKeepPicker>
  <span data-testid="kept"><Text msg={value(`${kept.length}:${stage}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>
