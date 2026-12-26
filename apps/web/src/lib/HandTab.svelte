<!--
  The Hand tab body (controller, 03 §5.7): the hider's cards from the game's
  snapshot. Tapping a card's Play or Details opens the sheets that
  `HandOverlays` draws, so a card can be played from here or from the forced
  discard on top of any tab.
-->
<script lang="ts">
  import { getGameRuntime } from "./game-runtime.ts";
  import HandPanel from "../views/HandPanel.svelte";

  const runtime = getGameRuntime();
  const { handUi } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const hand = $derived(ready?.hand);
</script>

{#if hand !== undefined}
  <HandPanel
    hand={hand}
    onPlay={(id) => handUi.play(id)}
    onDetails={(id) => handUi.openDetails(id)}
  />
{/if}
