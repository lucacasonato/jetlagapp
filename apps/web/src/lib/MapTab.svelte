<!--
  The Map tab body (controller): picks what the status panel shows from the
  game's snapshot, runs the map's controller (SCR-08) and wires the views to
  both.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { createEliminationService, systemLocalClock } from "@jetlag/client";
  import { distanceOrigin, featureDetails, softwareGl } from "@jetlag/map";
  import { Banner, Stack } from "@jetlag/ui";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { browserLocation } from "./controllers/ask-location.ts";
  import { GameMapController } from "./controllers/game-map.ts";
  import { HIDER_OFF_AT_START } from "./controllers/game-map-model.ts";
  import { mapLayersOf, seekersViewOn } from "./controllers/map-layers.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import { fill, ref } from "./screens.ts";
  import GameMapView from "../views/GameMapView.svelte";
  import type { GameMapSnapshot } from "../views/game-map.ts";
  import type { ActionState, DeclareState } from "./controllers/game.ts";
  import HidingPanel from "../views/HidingPanel.svelte";
  import MapTabLayout from "../views/MapTabLayout.svelte";
  import MovePanel from "../views/MovePanel.svelte";
  import PlanningPanel from "../views/PlanningPanel.svelte";
  import RunActions from "../views/RunActions.svelte";
  import SeekingPanel from "../views/SeekingPanel.svelte";
  import type {
    ActionView,
    DeclareView,
    EndStateView,
  } from "../views/types.ts";

  const runtime = getGameRuntime();
  const { controller } = runtime;
  const { app } = getAppContext();
  // Asked once: whether WebGL runs on the CPU here (see `GameMapView`).
  const slowGl = typeof document === "undefined" ? false : softwareGl();

  const mapController = new GameMapController({
    game: controller,
    maps: app.maps,
    elimination: () => createEliminationService(),
    location: browserLocation({
      geolocation: typeof navigator === "undefined"
        ? undefined
        : navigator.geolocation,
      serverNow: () => app.http.serverClock.now(),
      localNow: () => systemLocalClock.wall(),
    }),
  });
  let map = $state.raw<GameMapSnapshot>(mapController.snapshot());
  // Player ages are measured against a clock that moves.
  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    const off = mapController.onChange(() => {
      map = mapController.snapshot();
    });
    mapController.start();
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 1000);
    return () => {
      clearInterval(timer);
      off();
      mapController.stop();
    };
  });

  const snapshot = $derived(runtime.snapshot);
  const ready = $derived(snapshot.kind === "ready" ? snapshot : undefined);
  const run = $derived(ready?.model.run);

  function declareView(state: DeclareState, declared: string | undefined): DeclareView {
    return {
      declared,
      pending: state.kind === "pending" ? state.stationId : undefined,
      rejected: state.kind === "rejected",
    };
  }

  function actionView(state: ActionState): ActionView {
    return {
      pending: state.kind === "pending",
      rejected: state.kind === "rejected",
    };
  }

  // The end game, a found claim or scoring: that state comes first.
  const ending = $derived(
    ready?.end !== undefined &&
      (ready.end.endGameStarted || ready.end.claim !== undefined ||
        ready.end.settling),
  );

  const declare = $derived(
    ready === undefined ? undefined : declareView(ready.declare, run?.station ?? undefined),
  );
  const stationsView = $derived(ready?.stations ?? { kind: "idle" as const });
  const move = $derived(run?.move);

  // The layers the player chose in the Game tab.
  const layers = $derived(
    mapLayersOf(
      map.kind === "ready" ? map : undefined,
      ready?.model.role === "hider" ? HIDER_OFF_AT_START : [],
      runtime.layerChoices,
    ),
  );
  $effect(() => {
    mapController.seekersView(seekersViewOn(layers.visible));
  });

  // The tapped station or place. Distances are from the player while their
  // location is on, else from the hiding zone's centre.
  let picked = $state<{ kind: "station" | "poi"; id: string } | undefined>();
  const details = $derived.by(() => {
    if (picked === undefined || map.kind !== "ready") return undefined;
    const own = map.players.find((p) => p.group === "self");
    return featureDetails(
      map.scene,
      picked,
      distanceOrigin(own?.position, map.zones),
    );
  });
</script>

{#snippet actions(end: EndStateView)}
  {#if ready !== undefined}
    <RunActions
      role={ready.model.role}
      state={end}
      endGame={actionView(ready.actions.endGame)}
      claim={actionView(ready.actions.claim)}
      onEndGame={() => void controller.declareEndGame()}
      onClaim={() => void controller.claimFound()}
    />
  {/if}
{/snippet}

{#snippet mapView()}
  <GameMapView
    {map}
    now={clock}
    groups={layers.groups}
    visible={layers.visible}
    {details}
    onPick={(hit) => (picked = hit)}
    onLocate={(on) => mapController.locate(on)}
    onRetry={() => mapController.retry()}
    slowGl={slowGl}
  />
{/snippet}

{#snippet pinned()}
  {#if ready?.end !== undefined}{@render actions(ready.end)}{/if}
{/snippet}

{#if ready !== undefined && run !== undefined && declare !== undefined}
  <!-- The run's actions stay at the bottom while seeking, above the tabs. -->
  <MapTabLayout
    map={mapView}
    actions={run.phase !== "planning" && run.phase !== "hiding_period" &&
        move === undefined && ready.end !== undefined &&
        (ending || !run.stationOpen)
      ? pinned
      : undefined}
  >
    {#if run.phase === "planning"}
      <PlanningPanel
        role={ready.model.role}
        team={ready.hiderTeam}
        starting={ready.starting}
        onStart={() => void controller.startHiding()}
      />
    {:else if move !== undefined}
      <MovePanel
        role={ready.model.role}
        move={{
          timer: move.timer,
          original: ready.moveNames.original,
          declared: ready.moveNames.declared,
        }}
        stations={stationsView}
        declare={declareView(ready.declare, move.declared ?? undefined)}
        onDeclare={(id) => void controller.declareStation(id)}
        onRetryStations={() => controller.retryStations()}
      />
    {:else if run.phase === "hiding_period"}
      <HidingPanel
        role={ready.model.role}
        team={ready.hiderTeam}
        timer={run.hiding}
        stations={stationsView}
        {declare}
        stationName={ready.stationName}
        onDeclare={(id) => void controller.declareStation(id)}
        onRetryStations={() => controller.retryStations()}
      />
    {:else}
      <Stack gap="400">
        {#if map.kind === "ready" && map.outsideZoneM !== undefined}
          <div data-testid="outside-zone">
            <Banner
              tone="warning"
              title={ref("game.map.outsideZone", {
                distance: { metres: map.outsideZoneM },
              })}
            />
          </div>
        {/if}
        <SeekingPanel
          role={ready.model.role}
          clock={run.clock}
          confirming={run.stationOpen}
          confirmUntil={run.confirmUntil}
          startedAt={undefined}
          stationName={ready.stationName}
          quiet={ending}
          latest={map.kind === "ready" ? map.latest : undefined}
          now={clock}
          onOpenQuestion={(id) =>
            void goto(fill("/games/:gameId/questions/:questionId", {
              ...page.params,
              questionId: id,
            }))}
        />
      </Stack>
    {/if}
  </MapTabLayout>
{/if}
