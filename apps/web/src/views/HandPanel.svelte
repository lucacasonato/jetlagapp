<!--
  The Hand tab (03 §5.7, G11): the hider's cards in the hand tray, with the
  limit and the time in hand, and the size of the discard pile. On a phone the
  cards are a carousel (product owner's call), wider they are a row. The cards
  are sized so the pager and the actions stay above the tab bar. A view: props
  in, callbacks out (V2-17).
-->
<script lang="ts">
  import { EmptyState, HandTray, Stack, Text } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { HandPanelView } from "./types.ts";

  interface Props {
    hand: HandPanelView;
    onPlay: (cardId: string) => void;
    onDetails: (cardId: string) => void;
  }

  const { hand, onPlay, onDetails }: Props = $props();

  // The cards may take what is left of the screen below the top of this panel
  // once the meter, the pager, two actions and the tab bar have theirs. It is
  // measured, so each look's banner and tab bar count for what they are.
  const REM = 16;
  const BELOW_PANEL_REM = 21;
  let panel = $state<HTMLElement>();
  let innerHeight = $state(0);
  let top = $state(0);
  $effect(() => {
    void innerHeight;
    if (panel === undefined) return;
    top = panel.getBoundingClientRect().top;
  });
  const maxHeight = $derived(
    innerHeight === 0
      ? undefined
      : [
        Math.min(
          28 * REM,
          Math.max(15 * REM, innerHeight - top - BELOW_PANEL_REM * REM),
        ),
        "px",
      ].join(""),
  );
</script>

<svelte:window bind:innerHeight />

<div
  class="panel"
  bind:this={panel}
  style:--carousel-max-height={maxHeight}
  data-testid="hand-panel"
  data-count={hand.cards.length}
  data-limit={hand.limit}
>
  <Stack gap="400">
    {#if hand.cards.length === 0}
      <EmptyState
        icon="card.deck"
        title={ref("game.hand.emptyTitle")}
        body={ref("game.hand.emptyHint")}
      />
    {:else}
      <HandTray
        viewer="hider"
        cards={hand.cards}
        limit={hand.limit}
        playability={hand.playability}
        showTitle={false}
        {onPlay}
        {onDetails}
      />
    {/if}
    {#if hand.discarded > 0}
      <div data-testid="discard-count">
        <Text
          msg={ref("game.discard.count", { count: hand.discarded })}
          role="callout"
          tone="secondary"
          numeric
        />
      </div>
    {/if}
  </Stack>
</div>

<style>
  .panel {
    --carousel-bleed: var(--wp-space-400);
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 64rem;
    padding: var(--wp-space-400);
  }
</style>
