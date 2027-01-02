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
  import { Banner } from "@jetlag/ui";
  import { getGameRuntime } from "./game-runtime.ts";
  import { questionPath, ref } from "./screens.ts";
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
      void goto(questionPath(page.params, question));
      return;
    }
    if (hand?.cards.find((card) => card.id === id)?.kind === "curse") {
      runtime.desk.openCast(id);
      return;
    }
    handUi.play(id);
  }
</script>

{#if runtime.notice !== undefined}
  <div class="notice" data-testid="cast-notice">
    <Banner
      tone="info"
      title={runtime.notice}
      dismissible
      onDismiss={() => runtime.desk.dismissNotice()}
    />
  </div>
{/if}

{#if hand !== undefined && hand.castNow.length > 0}
  <div class="notice" data-testid="cast-now">
    <Banner
      tone="warning"
      title={ref("game.hand.castNow.title")}
      body={ref("game.hand.castNow.body")}
      actions={[{
        label: ref("game.hand.castNow.action"),
        variant: "primary",
        onPress: () => runtime.desk.openCast(hand?.castNow[0]?.id),
      }]}
    />
  </div>
{/if}

{#if hand !== undefined}
  <HandPanel
    hand={hand}
    onPlay={play}
    onDetails={(id) => handUi.openDetails(id)}
  />
{/if}

<style>
  .notice {
    box-sizing: border-box;
    inline-size: 100%;
    max-inline-size: 64rem;
    padding: var(--wp-space-400) var(--wp-space-400) 0;
  }
</style>
