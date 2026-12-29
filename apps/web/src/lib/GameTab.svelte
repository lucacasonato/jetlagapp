<!--
  The Game tab body (controller, 03 §2.7 G19): the day timers and the pause
  control, the standings, the map's settings (layers, legend, map rules), the
  run summaries and the way out of the shell. The rest of the tab (schedule,
  players, outbox) comes with its own tasks.

  The map's settings need the map: this tab reads it as the Map tab does,
  without this device's location, so the layer list and the legend name what
  the Map tab draws. The layer choices live with the game.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { createEliminationService } from "@jetlag/client";
  import type { MapLayerId } from "@jetlag/map";
  import { onMount } from "svelte";
  import { getAppContext } from "./context.ts";
  import { GameMapController } from "./controllers/game-map.ts";
  import { HIDER_OFF_AT_START } from "./controllers/game-map-model.ts";
  import {
    legendOf,
    mapLayersOf,
    seekersViewOn,
  } from "./controllers/map-layers.ts";
  import { fill } from "./screens.ts";
  import { getGameRuntime } from "./game-runtime.ts";
  import {
    pauseDeliveryOf,
    pauseLogOf,
    timersOf,
    zoneNoteOf,
  } from "./controllers/multi-day-model.ts";
  import { zoneDismissal } from "./controllers/zone-dismissal.ts";
  import DaysPanel from "../views/DaysPanel.svelte";
  import GamePanel from "../views/GamePanel.svelte";
  import type { GameMapSnapshot } from "../views/game-map.ts";

  const runtime = getGameRuntime();
  const { app } = getAppContext();

  const mapController = new GameMapController({
    game: runtime.controller,
    maps: app.maps,
    elimination: () => createEliminationService(),
    location: undefined,
  });
  let map = $state.raw<GameMapSnapshot>(mapController.snapshot());
  // The legend's player ages move on with a clock.
  let clock = $state(app.http.serverClock.now());
  onMount(() => {
    const off = mapController.onChange(() => {
      map = mapController.snapshot();
    });
    mapController.start();
    const timer = setInterval(() => {
      clock = app.http.serverClock.now();
    }, 5000);
    return () => {
      clearInterval(timer);
      off();
      mapController.stop();
    };
  });

  const ready = $derived(
    runtime.snapshot.kind === "ready" ? runtime.snapshot : undefined,
  );
  const runs = $derived(
    (ready?.summaries ?? []).map((s) => ({
      id: s.id,
      index: s.index,
      team: s.team,
      total: s.total,
    })),
  );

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
    mapController.seekersView(seekersViewOn(layers.visible));
  });

  function setLayers(ids: readonly MapLayerId[], on: boolean): void {
    runtime.layers.set(ids, on);
  }

  const dismissal = zoneDismissal(app.durable, runtime.controller.gameId);
  // Hidden until the device says whether it was closed before.
  let zoneClosed = $state(true);
  onMount(() => {
    void dismissal.read().then(
      (closed) => (zoneClosed = closed),
      () => (zoneClosed = false),
    );
  });
  const deviceZone = Temporal.Now.timeZoneId();

  const timers = $derived(
    ready === undefined || ready.ended
      ? []
      : timersOf(ready.state.game, ready.facts, runtime.now).header,
  );
  const zone = $derived(
    ready === undefined || zoneClosed || ready.ended
      ? undefined
      : zoneNoteOf(ready.facts.settings.timeZone, deviceZone, runtime.now),
  );
  const canPause = $derived(
    ready !== undefined && !ready.ended && ready.model.clock === "active" &&
      ready.model.role !== "spectator",
  );
  const pause = $derived(
    ready === undefined
      ? "idle" as const
      : pauseDeliveryOf(
        ready.records,
        ready.model.clock !== "active",
        runtime.now,
      ),
  );
  const log = $derived(
    ready === undefined ? [] : pauseLogOf(ready.state.game, ready.facts),
  );
</script>

{#if ready !== undefined}
  <DaysPanel
    {timers}
    {zone}
    {canPause}
    {pause}
    {log}
    onDismissZone={() => {
      zoneClosed = true;
      void dismissal.write().catch((error: unknown) => console.error(error));
    }}
    onPause={(reason, note) =>
    void runtime.controller.lifecycle.pause(reason, note)}
    onRetryPause={() => runtime.controller.retryNow()}
  />
  <GamePanel
    standings={ready.board.standings}
    teams={ready.board.teams}
    gameEnded={ready.over !== undefined}
    {runs}
    map={{
      state: map.kind,
      groups: layers.groups,
      visible: layers.visible,
      legend,
    }}
    onLayers={setLayers}
    onMapRules={() =>
      void goto(fill("/games/:gameId/map-rules/:categoryId?", page.params))}
    onOpenRun={(runId) =>
    void goto(fill("/games/:gameId/runs/:runId", { ...page.params, runId }))}
    onExit={() => void goto("/")}
  />
{/if}
