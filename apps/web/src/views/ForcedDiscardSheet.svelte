<!--
  Over the hand limit (03 §5.7, G10): a blocking sheet that appears whenever
  the hand is over the limit, from any cause, and cannot be dismissed. The hider
  discards, or plays a powerup that can be played, until the hand fits. It is
  the hand carousel with the one Discard under the card in the middle. A view:
  props in, callbacks out (V2-17). It stays mounted and follows `open`.
-->
<script lang="ts">
  import { HandTray, Sheet } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { HandPanelView } from "./types.ts";

  interface Props {
    open: boolean;
    hand: HandPanelView;
    onPlay: (cardId: string) => void;
    onDiscard: (cardId: string) => void;
    onDetails: (cardId: string) => void;
  }

  const { open, hand, onPlay, onDiscard, onDetails }: Props = $props();
</script>

<Sheet
  {open}
  title={ref("game.hand.forced.title")}
  size="large"
  blocking
  dismissible={false}
>
  <div class="forced" data-testid="forced-discard">
    <HandTray
      viewer="hider"
      cards={hand.cards}
      limit={hand.limit}
      playability={hand.playability}
      showTitle={false}
      {onPlay}
      {onDiscard}
      {onDetails}
    />
  </div>
</Sheet>

<style>
  .forced {
    /* The sheet's header, the meter, the banner, the pager and the actions
       take about 29rem of the sheet, which is 85% of the screen. */
    --carousel-max-height: clamp(15rem, calc(85svh - 29rem), 28rem);
  }
</style>
