<!--
  The in-game map (02 §3, 03 §2.9.1–2.9.2): the pinned map with the layers the
  viewer has on, and the credits. Only what moves the map sits on it, in one
  small group in the corner as phone maps have it: zoom on the web, my
  location, north and the whole game area. The layer list, the legend and
  the map rules are in the Game tab. A view: it draws what it is given
  (V2-17). Whether the camera follows the player is this view's own state.

  The text summary of the map is out of sight and named by the canvas, so a
  screen reader gets the same information as the picture.
-->
<script lang="ts">
  import {
    type CameraPadding,
    type CameraState,
    type CameraTarget,
    CONTROLS_CLEAR_PADDING,
    type FeatureDetails,
    type LayerGroup,
    type MapLayerId,
  } from "@jetlag/map";
  import {
    Banner,
    Button,
    defaultControls,
    FeatureDetail,
    MapAttribution,
    type MapControl,
    MapControls,
    type MapHandle,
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
    /** The map's layer list, for the summary. */
    groups: readonly LayerGroup[];
    /** The layers that are on. */
    visible: ReadonlySet<MapLayerId>;
    /** The tapped station or place, whose details are open. */
    details?: FeatureDetails | undefined;
    /** A station or place was tapped, or its details closed (`undefined`). */
    onPick?: (
      (hit: { kind: "station" | "poi"; id: string } | undefined) => void
    ) | undefined;
    onLocate: (on: boolean) => void;
    onRetry: () => void;
    /**
     * WebGL runs on the CPU on this device: the map is drawn only when the
     * person asks.
     */
    slowGl?: boolean;
  }

  const {
    map,
    now,
    groups,
    visible,
    details,
    onPick = () => {},
    onLocate,
    onRetry,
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
  let height = $state(0);
  // Only the buttons that move the map. A short map (a phone with the status
  // panel open) has no room for the web look's whole group: the whole-area
  // and compass buttons go.
  const controls = $derived<readonly MapControl[]>(
    look.value === "web" && height > 0 && height < 26 * 16
      ? ["zoom", "locate"]
      : defaultControls(look.value).filter((c) =>
        c !== "layers" && c !== "legend"
      ),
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
  data-layers={[...visible].sort().join(" ")}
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
      onTap={(hit) => {
        if (hit.kind === "station" || hit.kind === "poi") {
          onPick({ kind: hit.kind, id: hit.id });
        }
      }}
    >
      <MapControls
        {controls}
        bearing={live?.bearing ?? 0}
        {following}
        locateDisabled={ready.own === "none" || ready.own === "denied"}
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
      />
      <FeatureDetail {details} onClose={() => onPick(undefined)} />
      <MapAttribution entries={ready.attribution} placement="overlay" />
    </MapView>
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
