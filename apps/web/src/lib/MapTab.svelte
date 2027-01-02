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
  import { marksOf } from "./controllers/annotation-model.ts";
  import { fill, ref } from "./screens.ts";
  import type { AnnotationActions, AnnotationsView } from "../views/game-map.ts";
  import GameMapView from "../views/GameMapView.svelte";
  import MapStatusChip from "../views/MapStatusChip.svelte";
  import { mapStatusOf } from "./controllers/map-status.ts";
  import { deriveTraps } from "./controllers/trap-model.ts";

  const runtime = getGameRuntime();
  const { app } = getAppContext();

  /** What a refused note says: the server's word for it, or a plain one. */
  function problemOf(code: string) {
    switch (code) {
      case "annotation.limit":
        return ref("error.annotation.limit");
      case "annotation.not_found":
        return ref("error.annotation.not_found");
      case "annotation.id_conflict":
        return ref("error.annotation.id_conflict");
      default:
        return ref("game.notes.problem.body");
    }
  }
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

  // A Time Trap on the tapped station: its value grows with the hider clock.
  const trap = $derived.by(() => {
    if (picked?.kind !== "station" || ready === undefined) return undefined;
    return deriveTraps(ready.state, clock, () => undefined).stations.get(
      picked.id,
    );
  });

  const status = $derived(
    ready === undefined ? undefined : mapStatusOf(ready, drawn?.outsideZoneM),
  );

  // The seekers' notes and drawings (02 §4.6). Only a seeker's controller has
  // any, and only a seeker's map is given them.
  const notes = $derived(runtime.annotationsSnapshot);
  const annotations = $derived.by((): AnnotationsView | undefined => {
    if (notes.kind !== "ready" || ready?.model.role !== "seeker") {
      return undefined;
    }
    return {
      annotations: notes.annotations,
      drawn: notes.drawn,
      selected: notes.selected,
      canUndo: notes.canUndo,
      marks: new Map(
        [...marksOf(notes.annotations)].map(([id, m]) => [id, m.mark]),
      ),
      notice: notes.notice === undefined ? undefined : problemOf(notes.notice),
      focus: notes.focus,
      edit: notes.edit,
    };
  });
  const annotationActions: AnnotationActions = {
    onSelect: (id) => runtime.annotations.select(id),
    onCreate: (shape) => void runtime.annotations.create(shape),
    onUpdate: (id, shape) => void runtime.annotations.update(id, shape),
    onDelete: (id) => void runtime.annotations.remove(id),
    onUndo: () => void runtime.annotations.undo(),
    onMark: (stationId, mark) =>
      void runtime.annotations.markStation(stationId, mark),
    onDismissNotice: () => runtime.annotations.dismissNotice(),
  };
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
      {trap}
      onPick={(hit) => (picked = hit)}
      onGround={simulated === undefined ? undefined : (at) => {
        if (simulated.mode !== "armed") return false;
        simulated.place({ lat: at[1], lon: at[0] });
        return true;
      }}
      {annotations}
      {annotationActions}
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
