<!--
  The Map tab body (controller): the game's map, full screen (SCR-08). The
  run's panel and actions are in the Game tab; over the map there is only a
  slim chip with what must be glanceable (outside the zone, the run's clock),
  which opens the Game tab. The map's controller lives with the game
  (`GameRuntime.map`).
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { distanceOrigin, featureDetails, softwareGl } from "@jetlag/map";
  import { type Component, onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { HIDER_OFF_AT_START } from "./controllers/game-map-model.ts";
  import {
    legendOf,
    mapLayersOf,
    seekersViewOn,
  } from "./controllers/map-layers.ts";
  import type { SimulatedLocation } from "./controllers/simulated-location.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill } from "./screens.ts";
  import GameMapView from "../views/GameMapView.svelte";
  import MapStatusChip from "../views/MapStatusChip.svelte";
  import { mapStatusOf } from "./controllers/map-status.ts";

  const runtime = getGameRuntime();
  const { app } = getAppContext();
  // Asked once: whether WebGL runs on the CPU here (see `GameMapView`).
  const slowGl = typeof document === "undefined" ? false : softwareGl();

  // Makes up this device's position. Only local and staging builds have one:
  // the literal test is what drops this from a production bundle.
  const simulated = import.meta.env.JETLAG_SIMULATED_LOCATION === "1"
    ? app.simulatedLocation
    : undefined;
  // Its chip and keys are loaded after the page is up, and only then.
  let Simulator = $state.raw<Component<{ simulated: SimulatedLocation }>>();

  const map = $derived(runtime.mapSnapshot);
  // Player ages are measured against a clock that moves.
  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    // The elimination runs while the map is on screen.
    runtime.map.drawn(true);
    // A position kept from before a reload shows at once.
    if (simulated?.point !== undefined) runtime.map.locate(true);
    if (import.meta.env.JETLAG_SIMULATED_LOCATION === "1") {
      void import("./SimulatorLayer.svelte").then((loaded) => {
        Simulator = loaded.default;
      });
    }
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 1000);
    return () => {
      clearInterval(timer);
      runtime.map.drawn(false);
    };
  });

  const snapshot = $derived(runtime.snapshot);
  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);
  const drawn = $derived(map.kind === "ready" ? map : undefined);

  const layers = $derived(
    mapLayersOf(
      drawn,
      ready?.model.role === "hider" ? HIDER_OFF_AT_START : [],
      runtime.layerChoices,
    ),
  );
  const legend = $derived(legendOf(drawn, layers.visible, clock));
  $effect(() => {
    runtime.map.seekersView(seekersViewOn(layers.visible));
  });

  // The tapped station or place. Distances are from the player while their
  // location is on, else from the hiding zone's centre.
  let picked = $state<{ kind: "station" | "poi"; id: string } | undefined>();
  const details = $derived.by(() => {
    if (picked === undefined || drawn === undefined) return undefined;
    const own = drawn.players.find((p) => p.group === "self");
    return featureDetails(
      drawn.scene,
      picked,
      distanceOrigin(own?.position, drawn.zones),
    );
  });

  const status = $derived(
    ready === undefined ? undefined : mapStatusOf(ready, drawn?.outsideZoneM),
  );
</script>

{#snippet simulator()}
  {#if Simulator !== undefined && simulated !== undefined}
    <Simulator {simulated} />
  {/if}
{/snippet}

{#snippet chip()}
  {#if status !== undefined}
    <MapStatusChip
      {status}
      onOpen={() => void goto(fill("/games/:gameId/score", page.params))}
    />
  {/if}
{/snippet}

{#if ready !== undefined}
  <div class="tab" data-testid="map-tab">
    <GameMapView
      {map}
      now={clock}
      groups={layers.groups}
      visible={layers.visible}
      {legend}
      onLayers={(ids, on) => runtime.layers.set(ids, on)}
      onMapRules={() =>
        void goto(fill("/games/:gameId/map-rules/:categoryId?", page.params))}
      status={status === undefined ? undefined : chip}
      {details}
      onPick={(hit) => (picked = hit)}
      onGround={simulated === undefined ? undefined : (at) => {
        if (simulated.mode !== "armed") return false;
        simulated.place({ lat: at[1], lon: at[0] });
        return true;
      }}
      overlay={simulated === undefined ? undefined : simulator}
      onLocate={(on) => runtime.map.locate(on)}
      onRetry={() => runtime.map.retry()}
      {slowGl}
    />
  </div>
{/if}

<style>
  .tab {
    position: relative;
    block-size: 100%;
    min-block-size: 20rem;
  }
</style>
