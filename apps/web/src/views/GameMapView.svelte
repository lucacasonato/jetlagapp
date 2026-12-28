<!--
  The in-game map (02 §3, 03 §2.9.1–2.9.2): the pinned map with the layers the
  viewer may have, its controls, legend, credits and layer list, and the
  Map rules button (02 §1.14). A view: it draws what it is given (V2-17).
  Which layers are on, and which panel is open, is this view's own state.

  The text summary of the map is out of sight and named by the canvas, so a
  screen reader gets the same information as the picture.
-->
<script lang="ts">
  import {
    type CameraPadding,
    type CameraState,
    type CameraTarget,
    CONTROLS_CLEAR_PADDING,
    defaultVisible,
    type LayerAvailability,
    layerGroups,
    legendSections,
    type MapLayerId,
    stalenessTier,
  } from "@jetlag/map";
  import {
    Banner,
    Button,
    IconButton,
    LayerToggle,
    MapAttribution,
    type MapControl,
    MapControls,
    type MapHandle,
    MapLegend,
    MapSummary,
    MapView,
    Spinner,
    useLook,
  } from "@jetlag/ui";
  import { untrack } from "svelte";
  import type { GameMapSnapshot } from "./game-map.ts";
  import { ref } from "../lib/screens.ts";

  interface Props {
    map: GameMapSnapshot;
    now: Temporal.Instant;
    /** Layers that start switched off for this viewer. */
    offAtStart?: readonly MapLayerId[];
    onLocate: (on: boolean) => void;
    onMapRules: () => void;
    onRetry: () => void;
    /** The elimination layers are on or off (the hider's seekers' view). */
    onSeekersView?: ((on: boolean) => void) | undefined;
    /**
     * WebGL runs on the CPU on this device: the map is drawn only when the
     * person asks.
     */
    slowGl?: boolean;
  }

  const {
    map,
    now,
    offAtStart = [],
    onLocate,
    onMapRules,
    onRetry,
    onSeekersView,
    slowGl = false,
  }: Props = $props();

  const look = useLook();
  let drawing = $state(untrack(() => !slowGl));
  const ready = $derived(map.kind === "ready" ? map : undefined);

  // The players' ages on the map move on in steps of five seconds: each step
  // redraws the map, which is not free on a phone. Without players there is
  // nothing to age.
  let drawnNow: Temporal.Instant | undefined;
  const mapNow = $derived.by(() => {
    if (ready === undefined || ready.players.length === 0) return undefined;
    const step = now.round({
      smallestUnit: "second",
      roundingIncrement: 5,
      roundingMode: "floor",
    });
    if (drawnNow === undefined || !drawnNow.equals(step)) drawnNow = step;
    return drawnNow;
  });

  const overlays = $derived<LayerAvailability["overlays"]>(
    ready?.availability.overlays ?? [],
  );
  const groups = $derived(
    ready === undefined
      ? []
      : layerGroups(ready.scene, { ...ready.availability, overlays }),
  );
  // The person's choices are kept as changes, so a layer that appears later
  // (the elimination, a revealed zone) still starts as its default says.
  let changed = $state<ReadonlyMap<MapLayerId, boolean>>(new Map());
  const visible = $derived.by(() => {
    const on = new Set<MapLayerId>(
      [...defaultVisible(groups)].filter((id) => !offAtStart.includes(id)),
    );
    for (const [id, value] of changed) {
      if (value) on.add(id);
      else on.delete(id);
    }
    return on;
  });

  $effect(() => {
    onSeekersView?.(visible.has("eliminated") || visible.has("candidates"));
  });

  function set(id: MapLayerId, on: boolean): void {
    changed = new Map([...changed, [id, on]]);
  }

  function setMany(ids: readonly MapLayerId[], on: boolean): void {
    changed = new Map([...changed, ...ids.map((id) => [id, on] as const)]);
  }

  let handle = $state<MapHandle>();
  let live = $state<CameraState>();

  // The game area is framed clear of the control column and the credits, so
  // nothing on it sits under them.
  const padding: CameraPadding = CONTROLS_CLEAR_PADDING;
  // The hider sees their own zone first, with where they are; everyone else
  // the whole game area. It is worked out before the map is made, so the map
  // opens there, and it changes once, when the hider's zone appears: a new
  // object would move the camera again.
  let cameraKey = "";
  let cameraTarget: CameraTarget | undefined;
  const camera = $derived.by((): CameraTarget | undefined => {
    if (ready === undefined) return undefined;
    const framed = ready.focus !== undefined;
    const key = framed ? "focus" : "area";
    if (cameraTarget === undefined || (key !== cameraKey && framed)) {
      cameraKey = key;
      cameraTarget = {
        bounds: ready.focus ?? ready.scene.bbox,
        padding,
      };
    }
    return cameraTarget;
  });
  let following = $state(false);
  let layersOpen = $state(false);
  let legendOpen = $state(false);
  let layersButton = $state<HTMLButtonElement>();
  let height = $state(0);
  // A short map (a phone with the status panel open) has no room for the
  // web look's full column: the whole-area and compass buttons go.
  const controls = $derived<readonly MapControl[] | undefined>(
    look.value === "web" && height > 0 && height < 26 * 16
      ? ["zoom", "locate", "layers", "legend"]
      : undefined,
  );

  const own = $derived(ready?.players.find((p) => p.group === "self"));
  // Following moves the camera to each new fix. The zoom is read without
  // following it: the move itself changes the camera, which would loop.
  let followedAt = "";
  $effect(() => {
    const here = own;
    if (!following || here === undefined || handle === undefined) return;
    const key = here.position.join(",");
    if (key === followedAt) return;
    followedAt = key;
    const zoom = untrack(() => live?.zoom) ?? 15;
    handle.moveTo({ center: here.position, zoom }, false);
  });
  // A denied permission ends following.
  $effect(() => {
    if (ready?.own === "denied" || ready?.own === "none") following = false;
  });

  const sections = $derived(
    ready === undefined ? [] : legendSections({
      scene: ready.scene,
      visible,
      stationStates: new Set(ready.elimination?.stationStates.values() ?? []),
      players: ready.players.map((p) => ({
        role: p.role,
        group: p.group,
        tier: stalenessTier(p.fixAt, now),
      })),
      zones: ready.zones.map((z) => z.variant),
      questions: ready.questions.map((q) => ({
        geometry: q.geometry,
        mode: q.mode,
      })),
      eliminated: (ready.elimination?.eliminated.length ?? 0) > 0,
      candidates: (ready.elimination?.candidates.length ?? 0) > 0,
    }),
  );

  const summaryId = $props.id();
</script>

<!-- The data attributes say what is drawn, for tests and reports. -->
<div
  class="map"
  data-testid="game-map"
  data-state={map.kind}
  data-look={look.value}
  data-players={ready?.players.map((p) => `${p.group}:${p.role}`).sort().join(" ")}
  data-zones={ready?.zones.map((z) => z.variant).sort().join(" ")}
  data-remaining={ready?.elimination === undefined
  ? undefined
  : `${ready.elimination.remaining.remaining}/${ready.elimination.remaining.total}`}
  data-questions={ready?.questions.length}
  bind:clientHeight={height}
>
  {#if ready !== undefined && !drawing}
    <!-- WebGL runs on the CPU here: starting the map blocks the page for
         seconds, so it starts when asked. The summary still says what the
         map holds. -->
    <div class="notice" data-testid="map-on-demand">
      <Banner
        tone="info"
        title={ref("game.map.slow.title")}
        body={ref("game.map.slow.body")}
      />
      <Button
        variant="secondary"
        label={ref("game.map.slow.show")}
        onPress={() => (drawing = true)}
      />
      <div class="rules" data-testid="map-rules">
        <IconButton
          icon="ui.info"
          label={ref("game.map.rules")}
          onPress={onMapRules}
        />
      </div>
    </div>
    <div class="summary">
      <MapSummary
        id={summaryId}
        {groups}
        values={visible}
        players={ready.players}
        zones={ready.zones}
        remaining={ready.elimination?.remaining}
        eliminatedShare={ready.elimination?.eliminatedShare}
        {now}
      />
    </div>
  {:else if ready !== undefined}
    <MapView
      scene={ready.scene}
      basemap={ready.basemap}
      {visible}
      players={ready.players}
      zones={ready.zones}
      questions={ready.questions}
      eliminated={ready.elimination?.eliminated}
      candidates={ready.elimination?.candidates}
      stationStates={ready.elimination?.stationStates}
      now={mapNow}
      describedBy={summaryId}
      {camera}
      bind:handle
      onCamera={(c) => (live = c)}
      onGesture={() => (following = false)}
    >
      <MapControls
        {controls}
        bearing={live?.bearing ?? 0}
        {following}
        locateDisabled={ready.own === "none" || ready.own === "denied"}
        {layersOpen}
        {legendOpen}
        bind:layersElement={layersButton}
        onZoomIn={() => handle?.zoomIn()}
        onZoomOut={() => handle?.zoomOut()}
        onCompass={() => handle?.resetNorth()}
        onFit={() =>
          ready !== undefined &&
          handle?.moveTo({ bounds: ready.scene.bbox, padding })}
        onLocate={() => {
          following = !following;
          followedAt = "";
          onLocate(following);
          if (following && own !== undefined) {
            handle?.moveTo({ center: own.position, zoom: 15 });
          }
        }}
        onLayers={() => (layersOpen = !layersOpen)}
        onLegend={() => (legendOpen = !legendOpen)}
      />
      <div class="rules" data-testid="map-rules">
        <IconButton
          icon="ui.info"
          label={ref("game.map.rules")}
          onPress={onMapRules}
        />
      </div>
      <MapLegend {sections} expanded={legendOpen} toggle={false} placement="overlay" />
      <MapAttribution entries={ready.attribution} placement="overlay" />
    </MapView>
    <LayerToggle
      {groups}
      values={visible}
      onChange={set}
      onGroup={setMany}
      open={layersOpen}
      anchor={layersButton}
    />
    <div class="summary">
      <MapSummary
        id={summaryId}
        {groups}
        values={visible}
        players={ready.players}
        zones={ready.zones}
        remaining={ready.elimination?.remaining}
        eliminatedShare={ready.elimination?.eliminatedShare}
        {now}
      />
    </div>
  {:else if map.kind === "unavailable"}
    <div class="notice">
      <Banner
        tone="warning"
        title={ref("game.map.unavailable.title")}
        body={ref("game.map.unavailable.body")}
      />
      <Button variant="secondary" label={ref("game.map.unavailable.retry")} onPress={onRetry} />
    </div>
  {:else}
    <div class="notice">
      <Spinner size="md" label={ref("game.map.loading")} />
    </div>
  {/if}
</div>

<style>
  .map {
    position: absolute;
    inset: 0;
    background: var(--wp-map-base-land);
  }

  .rules {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
    z-index: 2;
    border-radius: var(--wp-radius-pill);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .map[data-look="web"] .rules {
    border-radius: var(--wp-radius-sm);
  }

  .summary {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .notice {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--wp-space-300);
    block-size: 100%;
    padding: var(--wp-space-400);
    box-sizing: border-box;
  }
</style>
