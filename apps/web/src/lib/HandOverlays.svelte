<!--
  The hand's sheets (controller, 03 §5.7, §5.8): the draw-and-keep picker, the
  forced discard, a card's details and the play sheet. They sit over every tab
  of the game shell, because a draw or a hand over the limit blocks the whole
  game until the hider has dealt with it. Seekers never get a hand, so for them
  this draws nothing. Every sheet stays mounted and opens and closes with its
  data, so each one leaves the way it came.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { crowFlightM } from "./controllers/ask-location.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import CardDetailSheet from "../views/CardDetailSheet.svelte";
  import DiscardConfirm from "../views/DiscardConfirm.svelte";
  import DrawKeepSheet from "../views/DrawKeepSheet.svelte";
  import ForcedDiscardSheet from "../views/ForcedDiscardSheet.svelte";
  import PowerupSheet from "../views/PowerupSheet.svelte";

  const runtime = getGameRuntime();
  const { controller, handUi } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const hand = $derived(ready?.hand);
  const state = $derived(ready?.handState);

  const detailCard = $derived(
    hand?.cards.find((card) => card.id === runtime.ui.detail),
  );
  const plan = $derived(
    runtime.ui.playing === undefined || hand === undefined
      ? undefined
      : hand.plans[runtime.ui.playing],
  );
  const discardCard = $derived(
    hand?.cards.find((card) => card.id === runtime.ui.discarding),
  );

  // A card that left the hand has nothing to show.
  $effect(() => {
    if (hand === undefined) return;
    if (runtime.ui.detail !== undefined && detailCard === undefined) {
      handUi.closeDetails();
    }
    if (runtime.ui.playing !== undefined && plan === undefined) handUi.closePlay();
    if (runtime.ui.discarding !== undefined && discardCard === undefined) {
      handUi.closeDiscard();
    }
  });

  /** A curse is cast from its own sheet; every other card is played. */
  function cast(id: string): void {
    if (hand?.cards.find((card) => card.id === id)?.kind === "curse") {
      handUi.closeDetails();
      runtime.desk.openCast(id);
      return;
    }
    handUi.play(id);
  }

  function discard(): void {
    const id = runtime.ui.discarding;
    handUi.closeDiscard();
    handUi.closeDetails();
    if (id !== undefined) void controller.discardCards([id]);
  }

  async function play(
    chosen: readonly string[],
    discardIds: readonly string[],
  ): Promise<void> {
    const id = runtime.ui.playing;
    if (id === undefined) return;
    const effect = plan?.effect;
    const moves = effect === "move" ||
      (effect === "duplicate" &&
        plan?.copies?.[chosen[0] ?? ""]?.effect === "move");
    if (await controller.playCard(id, chosen, discardIds)) {
      handUi.closePlay();
      handUi.closeDetails();
      // The Move window is in the Game tab, with the run's panel.
      if (moves) void goto(`/games/${page.params["gameId"] ?? ""}/score`);
    }
  }

  // How far each station is from the hider: from their own position when the
  // map has it, else from the station they hide at.
  const distances = $derived.by(() => {
    const list = ready?.stations.kind === "ready" ? ready.stations.list : [];
    if (list.length === 0) return undefined;
    const map = runtime.mapSnapshot;
    const own = map.kind === "ready"
      ? map.players.find((p) => p.group === "self")?.position
      : undefined;
    const home = list.find((s) => s.id === ready?.model.run?.station);
    const origin = own !== undefined
      ? { lon: own[0], lat: own[1] }
      : home === undefined
      ? undefined
      : { lon: home.lon, lat: home.lat };
    if (origin === undefined) return undefined;
    return Object.fromEntries(
      list.map((s) => [s.id, crowFlightM(origin, { lon: s.lon, lat: s.lat })]),
    );
  });

  const offer = $derived(hand?.offer);
  const reveal = $derived(offer === undefined ? state?.reveal : undefined);
  const forced = $derived(
    hand !== undefined && hand.overflow > 0 && offer === undefined &&
      reveal === undefined,
  );
</script>

{#if hand !== undefined && state !== undefined}
  <DrawKeepSheet
    {offer}
    status={state.keep}
    handLimit={hand.limit}
    onKeep={(ids) => offer !== undefined && void controller.keepCards(offer.id, ids)}
    onRetry={() => offer !== undefined && void controller.retryKeep(offer.id)}
  />
  <DrawKeepSheet
    offer={reveal === undefined ? undefined : {
      id: reveal.id,
      drawn: reveal.cards,
      keep: reveal.cards.length,
      mode: "keepAll",
      handCount: reveal.handCount,
    }}
    status="idle"
    handLimit={hand.limit}
    reveal
    onKeep={() => reveal !== undefined && controller.acknowledgeReveal(reveal.id)}
    onRetry={() => {}}
  />
  <ForcedDiscardSheet
    open={forced}
    {hand}
    onPlay={(id) => cast(id)}
    onDiscard={(id) => handUi.askDiscard(id)}
    onDetails={(id) => handUi.openDetails(id)}
  />
  <CardDetailSheet
    card={detailCard}
    playability={detailCard === undefined
    ? undefined
    : hand.playability[detailCard.id]}
    clarification={detailCard === undefined
    ? undefined
    : hand.clarifications[detailCard.id]}
    discarding={state.discard === "sending"}
    onPlay={(id) => cast(id)}
    onDiscard={(id) => handUi.askDiscard(id)}
    onClose={() => handUi.closeDetails()}
  />
  <PowerupSheet
    {plan}
    sending={state.play.kind === "sending"}
    failure={state.play.kind === "failed" ? state.play.reason : undefined}
    stations={ready?.stations ?? { kind: "idle" }}
    {distances}
    onPlay={(chosen, discardIds) => void play(chosen, discardIds)}
    onCancel={() => {
      controller.dismissPlay();
      handUi.closePlay();
    }}
    onDismissFailure={() => controller.dismissPlay()}
    onRetryStations={() => controller.retryStations()}
  />
  <DiscardConfirm
    name={discardCard?.name}
    onConfirm={discard}
    onCancel={() => handUi.closeDiscard()}
  />
{/if}
