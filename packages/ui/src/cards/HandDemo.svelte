<!--
  Story harness for HandTray: a hand over the limit, where each Discard takes a
  card out, until the hand is back at the limit and the banner goes. Play
  removes the card too and is counted.
-->
<script lang="ts">
  import { value } from "@jetlag/fixtures/messages";
  import Stack from "../foundations/Stack.svelte";
  import Text from "../foundations/Text.svelte";
  import { storyHand } from "../storydata-cards.ts";
  import type { CardPlayability, CardView } from "./cards.ts";
  import HandTray from "./HandTray.svelte";

  interface Props {
    limit?: number;
    display?: "docked" | "expanded";
  }

  const { limit = 6, display = "expanded" }: Props = $props();

  // svelte-ignore state_referenced_locally
  let cards = $state<CardView[]>([...storyHand("M", 7), ...storyHand("M", 1).map((card) => ({ ...card, id: "extra" }))]);
  let played = $state(0);
  let open = $state(true);

  const playability = $derived<Readonly<Record<string, CardPlayability>>>({});
</script>

<Stack gap="300">
  <HandTray
    viewer="hider"
    {cards}
    {limit}
    {playability}
    display={display === "docked" && !open ? "docked" : "expanded"}
    onDiscard={(id) => (cards = cards.filter((card) => card.id !== id))}
    onPlay={(id) => {
      played += 1;
      cards = cards.filter((card) => card.id !== id);
    }}
    onExpand={() => (open = true)}
    onCollapse={() => (open = false)}
  />
  <span data-testid="played"><Text msg={value(`${cards.length}:${played}`)} role="footnote" tone="secondary" numeric /></span>
</Stack>
