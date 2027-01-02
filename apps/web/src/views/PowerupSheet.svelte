<!--
  Playing a powerup from the hand (03 §5.8, G13): the design system's play flow
  for one card. A Duplicate that copies a card which discards first (Discard 1,
  Draw 2) asks for those cards in a second step, in the same sheet. If the
  server refuses the play, an alert says why and the sheet stays. A view:
  props in, callbacks out (V2-17). The sheet stays mounted and opens with
  `plan`, so it leaves the way it came.
-->
<script lang="ts">
  import {
    Dialog,
    ErrorState,
    PickList,
    PowerupPlayFlow,
    type TextContent,
  } from "@jetlag/ui";
  import { ref } from "../lib/screens.ts";
  import type { PlayPlanView, StationsView } from "./types.ts";

  interface Props {
    /** The card being played. Without it the sheet is closed. */
    plan: PlayPlanView | undefined;
    /** The play is on its way. */
    sending: boolean;
    /** The words for a refused play. */
    failure: TextContent | undefined;
    /** The official stations, for a Time Trap. */
    stations: StationsView;
    /** How far each station is from the hider, in metres, when it is known. */
    distances: Readonly<Record<string, number>> | undefined;
    /** `chosen`: cards to discard, or the card to copy. `discardIds`: a copy's own discards. */
    onPlay: (chosen: readonly string[], discardIds: readonly string[]) => void;
    onCancel: () => void;
    onDismissFailure: () => void;
    onRetryStations: () => void;
  }

  const {
    plan,
    sending,
    failure,
    stations,
    distances,
    onPlay,
    onCancel,
    onDismissFailure,
    onRetryStations,
  }: Props = $props();

  // What the sheet shows while it closes.
  let last = $state<PlayPlanView | undefined>(undefined);
  $effect.pre(() => {
    if (plan !== undefined) last = plan;
  });
  const shown = $derived(plan ?? last);

  let open = $state(false);
  let chosen = $state<readonly string[]>([]);
  let step = $state(0);
  let copyTarget = $state<string | undefined>(undefined);

  // A play starts clean.
  let wasOpen = false;
  $effect.pre(() => {
    const now = plan !== undefined;
    if (now && !wasOpen) {
      chosen = [];
      step = 0;
      copyTarget = undefined;
    }
    wasOpen = now;
    open = now;
  });

  let failureOpen = $state(false);
  $effect.pre(() => {
    failureOpen = failure !== undefined;
  });

  const copy = $derived(
    copyTarget === undefined ? undefined : shown?.copies?.[copyTarget],
  );
  // A copy of a card that discards first goes on to choose those cards.
  const second = $derived(copy?.choice);
  // A Time Trap, or a copy of one, asks for its station.
  const placing = $derived(
    shown?.effect === "timeTrap" || copy?.effect === "timeTrap",
  );
  // The nearest first, with how far each is: a trap goes where the seekers
  // will pass, and that is near the hider.
  const stationOptions = $derived.by(() => {
    if (stations.kind !== "ready") return [];
    const list = stations.list.map((s) => ({
      value: s.id,
      label: s.name,
      metres: distances?.[s.id],
    }));
    if (distances !== undefined) {
      list.sort((a, b) =>
        (a.metres ?? Infinity) - (b.metres ?? Infinity) ||
        a.label.localeCompare(b.label)
      );
    }
    return list.map(({ metres, ...option }) => ({
      ...option,
      ...(metres === undefined ? {} : {
        trailing: ref("game.pick.distance", { distance: { metres } }),
      }),
    }));
  });

  function play(ids: readonly string[]): void {
    if (shown === undefined) return;
    if (copyTarget !== undefined && (second !== undefined || placing)) {
      onPlay([copyTarget], ids);
      return;
    }
    if (shown.effect === "duplicate") {
      const target = ids[0];
      if (target === undefined) return;
      const next = shown.copies?.[target];
      if (next?.choice !== undefined || next?.effect === "timeTrap") {
        copyTarget = target;
        chosen = [];
        step = 0;
        return;
      }
      onPlay([target], []);
      return;
    }
    onPlay(ids, []);
  }
</script>

{#if shown !== undefined}
    <PowerupPlayFlow
      bind:open
      bind:chosen
      bind:step
      card={shown.card}
      effect={placing
      ? "timeTrap"
      : second === undefined
      ? shown.effect
      : "discardDraw"}
      hand={second === undefined ? shown.hand : second.cards}
      choice={second === undefined ? shown.choice : second}
      moveWindow={second === undefined ? shown.moveWindow : undefined}
      {placement}
      placementValid={chosen.length > 0}
      playing={sending}
      onPlay={play}
      {onCancel}
    />
{/if}

{#snippet placement()}
  <div data-testid="trap-stations">
    {#if stations.kind === "unavailable"}
      <ErrorState
        title={ref("game.hiding.station.unavailableTitle")}
        body={ref("game.hiding.station.unavailableBody")}
        onRetry={onRetryStations}
        level={3}
      />
    {:else}
      <PickList
        label={ref("game.powerup.step.place")}
        options={stationOptions}
        value={chosen[0]}
        loading={stations.kind !== "ready"}
        onChange={(id) => (chosen = [id])}
      />
    {/if}
  </div>
{/snippet}

<Dialog
  bind:open={failureOpen}
  title={ref("game.hand.playFailed.title")}
  body={failure}
  actions={[{
    label: ref("common.action.gotIt"),
    cancel: true,
    onPress: onDismissFailure,
  }]}
  onDismiss={onDismissFailure}
/>
