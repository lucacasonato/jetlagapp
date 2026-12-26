<!--
  Draw and keep (03 §2.9.5, G9): a blocking sheet with the cards the server
  dealt. The hider keeps the right number and confirms; until then nothing else
  in the game can be done. Also used, not blocking, to show cards a powerup
  drew straight into the hand. A view: props in, callbacks out (V2-17).

  The sheet stays mounted and opens and closes with `offer`: taking an open
  layer out of the page in one go would skip its exit and its focus return.
-->
<script lang="ts">
  import { DrawKeepPicker, Sheet } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { OfferPanelView } from "./types.ts";

  interface Props {
    /** The cards to show. Without it the sheet is closed. */
    offer: OfferPanelView | undefined;
    /** The keep is on its way to the server, or the server refused it. */
    status: "idle" | "sending" | "error";
    handLimit: number | "unlimited";
    /** A reveal of cards already in the hand: it can be closed. */
    reveal?: boolean;
    onKeep: (cardIds: readonly string[]) => void;
    onRetry: () => void;
  }

  const {
    offer,
    status,
    handLimit,
    reveal = false,
    onKeep,
    onRetry,
  }: Props = $props();

  // What the sheet shows while it closes.
  let last = $state<OfferPanelView | undefined>(undefined);
  $effect.pre(() => {
    if (offer !== undefined) last = offer;
  });
  const shown = $derived(offer ?? last);

  let open = $state(false);
  $effect.pre(() => {
    open = offer !== undefined;
  });

  let selected = $state<readonly string[]>([]);
  // Another offer starts with no cards chosen.
  $effect.pre(() => {
    void offer?.id;
    selected = [];
  });

  const stage = $derived(
    status === "sending"
      ? "confirming"
      : status === "error"
      ? "error"
      : "choosing",
  );
</script>

{#if shown !== undefined}
  <Sheet
    bind:open
    title={ref(reveal ? "game.draw.revealTitle" : "game.draw.sheetTitle")}
    size="large"
    blocking={!reveal}
    dismissible={reveal}
    onDismiss={() => onKeep(shown.drawn.map((card) => card.id))}
  >
    <div class="picker" data-testid={reveal ? "draw-reveal" : "draw-picker"}>
      <DrawKeepPicker
        drawn={shown.drawn}
        keep={shown.keep}
        mode={shown.mode === "keepAll" ? "keepAll" : "normal"}
        round={shown.round}
        {stage}
        handCount={shown.handCount}
        {handLimit}
        pickBy={shown.pickBy}
        bind:selected
        onConfirm={onKeep}
        {onRetry}
      />
    </div>
  </Sheet>
{/if}

<style>
  .picker {
    /* The sheet's header, the heading, the pager, the counter and the button
       take about 20rem of the sheet, which is 85% of the screen. */
    --carousel-max-height: clamp(15rem, calc(85svh - 20rem), 28rem);
  }
</style>
