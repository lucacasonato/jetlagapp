<!--
  The map editor (controller, 03 §4.1 M3): builds the editor controller for
  the map, makes the view's model from its draft and the last build's map,
  and turns the view's callbacks into edits, decisions, builds and publishes.
-->
<script lang="ts">
  import { goto } from "$app/navigation";
  import { ErrorState, Skeleton } from "@jetlag/ui";
  import { onMount } from "svelte";
  import MapEditorView from "../views/MapEditorView.svelte";
  import type { MapEditorViewActions, MapEditorViewModel } from "../views/map-editor.ts";
  import { getAppContext } from "./context.ts";
  import {
    boundaryResults,
    buildBlocker,
    buildViewOf,
    draftGaps,
    duplicatesOf,
    editorBasemap,
    editorScene,
    mapStepStatus,
    reviewStepStatus,
    partsOfDoc,
    stationCountFor,
    stationViews,
    transitSystems,
    WORLD_BBOX,
  } from "./controllers/map-draft.ts";
  import { MapEditorController, type MapEditorModel } from "./controllers/map-editor.ts";
  import { mapPath } from "./controllers/maps.ts";
  import { DEFAULT_BASEMAP_FALLBACK_URL } from "../build/csp.ts";
  import { TRANSIT_MODES } from "@jetlag/map";
  import Screen from "./Screen.svelte";

  const { mapId }: { mapId: string } = $props();
  const { app, back } = getAppContext();

  const storage = (() => {
    try {
      return globalThis.localStorage;
    } catch {
      return undefined;
    }
  })();

  // svelte-ignore state_referenced_locally
  const controller = new MapEditorController({
    api: app.http.api,
    mapId,
    apiBase: app.apiBase,
    now: () => app.http.serverClock.now(),
    storage,
    lang: app.locale,
  });
  // The hosted basemap of a map with no build yet (`config.json`, 02 §2.2).
  // svelte-ignore state_referenced_locally
  const fallbackUrl = app.config.basemapFallbackUrl ?? DEFAULT_BASEMAP_FALLBACK_URL;
  let model = $state.raw<MapEditorModel>(controller.model);

  const zones = (() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [Temporal.Now.timeZoneId()];
    }
  })();

  onMount(() => {
    const stop = controller.subscribe(() => (model = controller.model));
    void controller.start();
    const online = () => controller.retry();
    globalThis.addEventListener("online", online);
    return () => {
      globalThis.removeEventListener("online", online);
      stop();
      controller.dispose();
    };
  });

  const view = $derived.by((): MapEditorViewModel | undefined => {
    if (model.kind !== "ready") return undefined;
    const doc = model.doc;
    const data = model.map?.data;
    const stations = stationViews(data, doc);
    const modes = doc.transit?.modes ?? TRANSIT_MODES;
    // What the server says of the current build: queued, running, failed or
    // built (a map on screen from an older build is not a success).
    const build = buildViewOf(model.build);
    const hasMap = model.map !== undefined;
    const entries = model.build?.state === "succeeded" ? model.build.entries : [];
    // Before a build, a hosted world map; after one, its own basemap.
    const base = editorBasemap(model.map, fallbackUrl);
    return {
      title: model.title,
      description: model.description,
      region: model.region,
      timeZone: doc.primaryTimeZone,
      zones,
      missing: draftGaps(doc),
      saveState: model.saveState,
      savedAt: model.savedAt,
      canUndo: model.canUndo,
      canRedo: model.canRedo,
      parts: partsOfDoc(doc),
      exclusions: doc.exclusions ?? [],
      stations,
      systems: transitSystems(data, doc),
      modes,
      stationCount: data === undefined ? undefined : stationCountFor(stations, modes),
      lineStations: new Map((data?.lines ?? []).map((l) => [l.id, l.stations])),
      scene: editorScene(model.map?.scene, doc.border?.bbox ?? model.map?.scene.bbox ?? WORLD_BBOX),
      basemap: base.basemap,
      attribution: base.attribution,
      basemapFallback: base.fallback,
      hasMap: model.map !== undefined,
      mapLoading: model.mapLoading,
      placeQuery: model.places.query,
      placeSearch: model.places.state,
      places: boundaryResults(model.places.results),
      build,
      transitStatus: mapStepStatus(build, hasMap, false),
      stationsStatus: mapStepStatus(build, hasMap, stations.some((s) => s.issue !== undefined)),
      reviewStatus: reviewStepStatus(build, entries),
      buildBlocker: buildBlocker(draftGaps(doc)),
      entries,
      building: model.building,
      publishState: model.publish.state,
      publishedVersion: model.publish.version,
      problem: model.problem,
    };
  });

  const actions: MapEditorViewActions = {
    back: () => back.pop(mapPath(mapId)),
    undo: () => void controller.undo(),
    redo: () => void controller.redo(),
    takeOver: () => void controller.takeOver(),
    reload: () => void controller.reload(),
    dismissProblem: () => controller.dismissProblem(),
    setTitle: (title) => void controller.setTitle(title),
    setDescription: (d) => void controller.setDescription(d),
    setTimeZone: (z) => controller.setTimeZone(z),
    setBorder: (parts) => controller.setBorder(parts),
    searchPlaces: (query) => void controller.searchPlaces(query),
    addPlace: (id, mode) => controller.addPlace(id, mode),
    setExclusions: (zs) => controller.setExclusions(zs),
    setMode: (mode, on) => controller.setMode(mode, on),
    setSystem: (id, on) => controller.setSystem(id, on),
    rename: (ref, name) => void controller.decide({ type: "rename", ref, name }),
    include: (ref, included, reason) =>
      void controller.decide(
        included ? { type: "restore", ref } : { type: "remove", ref, ...(reason === undefined ? {} : { reason }) },
      ),
    merge: (into, ids) => void controller.decide({ type: "merge", refs: [into, ...ids] }),
    addStation: (at, name, modes) => void controller.decide({ type: "add", at, name, modes }),
    duplicatesOf: (id) => (view === undefined ? [] : duplicatesOf(view.stations, id)),
    build: () => void controller.build(),
    publish: (changelog, acknowledged) => void controller.publish(changelog, acknowledged),
    openVersions: () => void goto(mapPath(mapId)),
  };
</script>

<Screen id="mapEditor" bar={false}>
  <div class="host" data-testid="map-editor-screen" data-state={model.kind}>
    {#if view !== undefined}
      <MapEditorView model={view} {actions} />
    {:else if model.kind === "loading"}
      <div class="wait"><Skeleton shape="map" /></div>
    {:else}
      <div class="wait">
        <ErrorState
          title={{ key: model.kind === "notFound" ? "maps.editor.notFound.title" : "maps.editor.failed.title" }}
          body={{ key: model.kind === "notFound" ? "maps.editor.notFound.body" : "maps.editor.failed.body" }}
          onRetry={model.kind === "failed" ? () => void controller.start() : undefined}
        />
      </div>
    {/if}
  </div>
</Screen>

<style>
  .host {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 30rem;
  }

  .wait {
    flex: 1;
    padding: var(--wp-space-400);
  }
</style>
