<!--
  The Hand tab body (controller, 03 §5.7): the hider's cards from the game's
  snapshot. Tapping a card's Play or Details opens the sheets that
  `HandOverlays` draws, so a card can be played from here or from the forced
  discard on top of any tab. Veto and Randomize are played from the page of
  the question that waits, so Play takes the hider there.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill } from "./screens.ts";
  import HandPanel from "../views/HandPanel.svelte";

  const runtime = getGameRuntime();
  const { handUi } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const hand = $derived(ready?.hand);

  function play(id: string): void {
    const question = hand?.pendingQuestionId;
    if (question !== undefined && hand?.answerCards.includes(id) === true) {
      void goto(fill("/games/:gameId/questions/:questionId", {
        ...page.params,
        questionId: question,
      }));
      return;
    }
    handUi.play(id);
  }
</script>

{#if hand !== undefined}
  <HandPanel
    hand={hand}
    onPlay={play}
    onDetails={(id) => handUi.openDetails(id)}
  />
{/if}
