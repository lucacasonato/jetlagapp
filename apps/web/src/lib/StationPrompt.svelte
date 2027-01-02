<!--
  "Hiding period over. Where are you?" (controller, 03 §5.2, G21): the hider
  owes a station once seeking has started without one, or once a Move window
  ended without one. Like the other blocking sheets (03 §2.2) it sits over
  every tab of the game shell, so the hider can look at the map or the feed
  while deciding, and there is only ever one of it.
-->
<script lang="ts">
  import { getGameRuntime } from "./game-runtime.ts";
  import type { DeclareState } from "./controllers/game.ts";
  import {
    herePosition,
    stationSearchOf,
  } from "./controllers/station-search.ts";
  import StationSheet from "../views/StationSheet.svelte";
  import type { DeclareView } from "../views/types.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const run = $derived(ready?.model.run);

  function declareView(
    state: DeclareState,
    declared: string | undefined,
  ): DeclareView {
    return {
      declared,
      pending: state.kind === "pending" ? state.stationId : undefined,
      rejected: state.kind === "rejected",
    };
  }

  // A Move window that ended without a station: the old station is not the
  // answer, so none is marked as declared.
  const afterMove = $derived(run?.stationOpen === true && run.zoneLocked);
  const declare = $derived(
    ready === undefined
      ? undefined
      : declareView(
        ready.declare,
        afterMove ? undefined : run?.station ?? undefined,
      ),
  );
  const open = $derived(
    ready?.model.role === "hider" && run?.stationOpen === true,
  );

  // The station search: the query, and the nearest stations to this device
  // while nothing is typed.
  const stations = $derived(ready?.stations ?? { kind: "idle" as const });
  const map = $derived(runtime.mapSnapshot);
  let query = $state("");
  const search = $derived(
    stationSearchOf({
      stations: stations.kind === "ready" ? stations.list : [],
      query,
      here: map.kind === "ready" ? herePosition(map.players) : undefined,
    }),
  );
</script>

{#if ready !== undefined && declare !== undefined}
  <StationSheet
    {open}
    {stations}
    {declare}
    {search}
    onQuery={(next) => (query = next)}
    {afterMove}
    onDeclare={(id) => void controller.declareStation(id)}
    onRetryStations={() => controller.retryStations()}
  />
{/if}
