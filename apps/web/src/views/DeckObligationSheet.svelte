<!--
  A deck operation the hider owes (03 §5.9): the Prophet shows the top cards of
  the draw pile and asks for their new order, the Empty Mind shows the draw
  pile and asks for the cards to take. Like the other blocking sheets (the
  station, the draw) it cannot be dismissed, because the next question is
  held until it is done; it can be lowered to look at the map. The answer is a
  hold: neither can be taken back. A view: props in, callbacks out (V2-17).
-->
<script lang="ts">
  import {
    Banner,
    CardOrder,
    CardSelectGrid,
    HoldToConfirm,
    Sheet,
    Stack,
    Text,
    type TextContent,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { DeckObligation } from "../lib/controllers/expansion-model.ts";

  interface Props {
    obligation: DeckObligation | undefined;
    sending: boolean;
    failure: TextContent | undefined;
    onReorder: (order: readonly string[]) => void;
    onPick: (cardIds: readonly string[]) => void;
  }

  const { obligation, sending, failure, onReorder, onPick }: Props = $props();

  // What the sheet shows while it closes.
  let last = $state<DeckObligation | undefined>(undefined);
  $effect.pre(() => {
    if (obligation !== undefined) last = obligation;
  });
  const shown = $derived(obligation ?? last);

  let order = $state<readonly string[] | undefined>(undefined);
  let picked = $state<readonly string[]>([]);
  let key = "";
  $effect.pre(() => {
    // A new operation starts clean.
    const next = obligation === undefined
      ? ""
      : `${obligation.kind}:${obligation.cards.map((c) => c.id).join(",")}`;
    if (next !== "" && next !== key) {
      order = undefined;
      picked = [];
    }
    key = next;
  });

  const ready = $derived(
    shown?.kind === "search" ? picked.length === shown.picks : true,
  );
</script>

<Sheet
  open={obligation !== undefined}
  title={ref(shown?.kind === "search" ? "game.deckPick.search.title" : "game.deckPick.reorder.title")}
  size="large"
  blocking
  dismissible={false}
>
  <div data-testid="deck-obligation" data-kind={shown?.kind}>
    <Stack gap="300">
      {#if shown?.kind === "reorder"}
        <Text msg={ref("game.deckPick.reorder.body", { count: shown.cards.length })} role="body" tone="secondary" />
        <CardOrder cards={shown.cards} bind:order disabled={sending} />
        <div data-testid="confirm-order">
        <HoldToConfirm
          label={ref("game.deckPick.reorder.confirm")}
          size="lg"
          fullWidth
          disabled={sending}
          onConfirm={() => onReorder(order ?? shown.cards.map((c) => c.id))}
        />
        </div>
      {:else if shown?.kind === "search"}
        <Text msg={ref("game.deckPick.search.body", { count: shown.picks })} role="body" tone="secondary" />
        <CardSelectGrid
          cards={shown.cards}
          constraint={{ type: "count", count: shown.picks }}
          bind:selected={picked}
          disabled={sending}
        />
        <div data-testid="confirm-pick">
        <HoldToConfirm
          label={ref("game.deckPick.search.confirm")}
          size="lg"
          fullWidth
          disabled={!ready || sending}
          disabledReason={ready ? undefined : ref("game.deckPick.search.choose", { count: shown.picks })}
          onConfirm={() => onPick(picked)}
        />
        </div>
      {/if}
      {#if failure !== undefined}
        <Banner tone="danger" title={ref("game.deckPick.refused")} body={failure} />
      {/if}
    </Stack>
  </div>
</Sheet>
