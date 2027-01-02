<!--
  The in-game map (02 §3, 03 §2.9.1–2.9.2): the pinned map, full screen, with
  the layers the viewer has on and only floating controls over it: one group
  in the corner (zoom on the web, my location, north, the whole game area,
  layers, legend), the Map rules button (02 §1.14), a slim status chip
  (`status`) and the credits. The run's panel and actions are in the Game
  tab. A view: it draws what it is given (V2-17). Whether the camera follows
  the player, and which panel is open, is this view's own state.

  The text summary of the map is out of sight and named by the canvas, so a
  screen reader gets the same information as the picture.
-->
<script lang="ts">
  import {
    type CameraState,
    type CameraTarget,
    FIT_MARGIN,
    type FeatureDetails,
    type LayerGroup,
    type LegendSection,
    type MapLayerId,
    type Position,
    shownExclusion,
  } from "@jetlag/map";
  import {
    annotationCamera,
    Banner,
    Button,
    defaultControls,
    FeatureDetail,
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
  import { type ComponentProps, type Snippet, untrack } from "svelte";
  import type {
    AnnotationActions,
    AnnotationsView,
    GameMapSnapshot,
  } from "./game-map.ts";
  import MapAnnotations from "./MapAnnotations.svelte";
  import StationMarks from "./StationMarks.svelte";
  import { ref } from "../lib/screens.ts";

  interface Props {
    map: GameMapSnapshot;
    now: Temporal.Instant;
    /** The map's layer list, for the summary. */
    groups: readonly LayerGroup[];
    /** The layers that are on. */
    visible: ReadonlySet<MapLayerId>;
    /** What the legend lists: what the map shows now. */
    legend: readonly LegendSection[];
    /** Layers switched on or off in the layer list. */
    onLayers: (ids: readonly MapLayerId[], on: boolean) => void;
    onMapRules: () => void;
    /** A slim chip over the top of the map: what must be glanceable. */
    status?: Snippet | undefined;
    /** The tapped station or place, whose details are open. */
    details?: FeatureDetails | undefined;
    /** A Time Trap on the tapped station, with what it is worth now. */
    trap?: ComponentProps<typeof FeatureDetail>["trap"];
    /** A station or place was tapped, or its details closed (`undefined`). */
    onPick?: (
      (hit: { kind: "station" | "poi"; id: string } | undefined) => void
    ) | undefined;
    /**
     * A tap on the map, anywhere, before it is taken as a pick. `true`: the
     * screen used it (to place the simulated position), and the map then
     * follows the player to where it was put.
     */
    onGround?: ((at: Position) => boolean) | undefined;
    /**
     * The seekers' annotations and what can be done with them. Seekers only:
     * a hider's map is never given any (02 §4.6, D6).
     */
    annotations?: AnnotationsView | undefined;
    annotationActions?: AnnotationActions | undefined;
    /** Drawn over the map in every state (the location simulator's chip). */
    overlay?: Snippet | undefined;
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
    legend,
    onLayers,
    onMapRules,
    status,
    details,
    trap,
    onPick = () => {},
    onGround,
    annotations,
    annotationActions,
    overlay,
    onLocate,
    onRetry,
    slowGl = false,
  }: Props = $props();

  const look = useLook();
  let drawing = $state(untrack(() => !slowGl));
  const ready = $derived(map.kind === "ready" ? map : undefined);
  // What is hatched: the controller's one shape for the layers that are on.
  const excluded = $derived(ready === undefined ? [] : shownExclusion(ready.exclusion, visible));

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

  // The game area is framed in the part of the map nothing covers (the map
  // measures its overlays: `clearOverlays`), with a small even margin.
  const padding = FIT_MARGIN;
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
  // The layer list and the legend bind these, so the buttons show what is
  // open however it closes (✕, Escape, a press outside, the other panel).
  let layersOpen = $state(false);
  let legendOpen = $state(false);
  let layersButton = $state<HTMLButtonElement>();
  let legendButton = $state<HTMLButtonElement>();
  let height = $state(0);
  let width = $state(0);
  // The seekers' drawing tools are open.
  let annotateOpen = $state(false);
  // On a wide map the tools are a rail in the corner that holds the map rules
  // button and the status chip: while it is open they give way to it.
  const railed = $derived(annotateOpen && width >= 640);
  // A short map has no room for the web look's whole group: the whole-area
  // and compass buttons go. Seekers have one more button, for their notes.
  const controls = $derived<readonly MapControl[]>([
    ...(look.value === "web" && height > 0 && height < 26 * 16
      ? (["zoom", "locate", "layers", "legend"] as const)
      : defaultControls(look.value)),
    ...(annotations === undefined ? [] : (["annotate"] as const)),
  ]);

  // The list asked for an annotation to be shown: the camera goes to it.
  const stationPositions = $derived(
    new Map(
      ready?.scene.stations.features.map((
        f,
      ) => [f.properties.id, f.geometry.coordinates] as const) ?? [],
    ),
  );
  let focusedAt = 0;
  $effect(() => {
    const ask = annotations?.focus;
    if (ask === undefined || ask.n === focusedAt || handle === undefined) {
      return;
    }
    focusedAt = ask.n;
    const found = annotations?.annotations.find((a) => a.id === ask.id);
    const target = found === undefined
      ? undefined
      : annotationCamera(found, (id) => stationPositions.get(id));
    if (target !== undefined) {
      following = false;
      handle.moveTo(target);
    }
  });


  const stationNames = $derived(
    new Map(
      ready?.scene.stations.features.map((
        f,
      ) => [f.properties.id, f.properties.name] as const) ?? [],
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

{#snippet marks(d: FeatureDetails)}
  {#if d.kind === "station" && annotations !== undefined && annotationActions !== undefined}
    <StationMarks
      current={annotations.marks.get(d.id)}
      onMark={(mark) => annotationActions.onMark(d.id, mark)}
    />
  {/if}
{/snippet}

<!-- The data attributes say what is drawn, for tests and reports. -->
<div
  class="map"
  data-testid="game-map"
  data-state={map.kind}
  data-look={look.value}
  data-players={ready?.players.map((p) => `${p.group}:${p.role}`).sort().join(" ")}
  data-own-at={own === undefined
  ? undefined
  : `${own.position[1].toFixed(5)},${own.position[0].toFixed(5)}`}
  data-zones={ready?.zones.map((z) => z.variant).sort().join(" ")}
  data-trapped={ready === undefined
  ? undefined
  : [...ready.stationStates].filter(([, state]) => state === "timeTrap")
    .map(([id]) => id).sort().join(" ")}
  data-remaining={ready?.elimination === undefined
  ? undefined
  : `${ready.elimination.remaining.remaining}/${ready.elimination.remaining.total}`}
  data-applied={ready?.elimination?.applied}
  data-questions={ready?.questions.length}
  data-shading={ready?.shading.join(" ")}
  data-annotations={annotations?.annotations.length}
  data-annotations-pending={annotations?.annotations.filter((a) => a.pending === true).length}
  data-shaded={ready?.elimination === undefined
  ? undefined
  : ready.elimination.eliminatedShare.toFixed(4)}
  data-layers={[...visible].sort().join(" ")}
  data-annotating={railed || undefined}
  bind:clientHeight={height}
  bind:clientWidth={width}
  data-map-frame
>
  <!-- Over the map in every state: drawn, waiting to be asked for, loading. -->
  {#if status !== undefined}
    <div class="status" data-map-overlay>{@render status()}</div>
  {/if}
  {#if annotations?.notice !== undefined && annotationActions !== undefined}
    <div class="problem" data-testid="annotation-problem">
      <Banner
        tone="warning"
        title={ref("game.notes.problem.title")}
        body={annotations.notice}
        dismissible
        onDismiss={annotationActions.onDismissNotice}
      />
    </div>
  {/if}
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
      eliminated={excluded}
      candidates={ready.elimination?.candidates}
      stationStates={ready.stationStates}
      now={mapNow}
      describedBy={summaryId}
      {camera}
      clearOverlays
      bind:handle
      onCamera={(c) => (live = c)}
      onGesture={() => (following = false)}
      selected={details === undefined
      ? undefined
      : { kind: details.kind, id: details.id }}
      onTap={(hit, at) => {
        if (onGround?.(at) === true) {
          following = true;
          followedAt = "";
          onLocate(true);
          handle?.moveTo({ center: at, zoom: Math.max(live?.zoom ?? 0, 15) });
          return;
        }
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
        {layersOpen}
        {legendOpen}
        {annotateOpen}
        onAnnotate={() => (annotateOpen = !annotateOpen)}
        bind:layersElement={layersButton}
        bind:legendElement={legendButton}
        onZoomIn={() => handle?.zoomIn()}
        onZoomOut={() => handle?.zoomOut()}
        onCompass={() => handle?.resetNorth()}
        onFit={() => handle?.fit()}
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
      <div class="rules" data-testid="map-rules" data-map-overlay>
        <IconButton
          icon="ui.info"
          label={ref("game.map.rules")}
          onPress={onMapRules}
        />
      </div>
      {#if annotations !== undefined && annotationActions !== undefined}
        <MapAnnotations
          annotations={annotations.annotations}
          drawn={annotations.drawn}
          selected={annotations.selected}
          open={annotateOpen}
          canUndo={annotations.canUndo}
          stationName={(id) => stationNames.get(id)}
          edit={annotations.edit}
          onSelect={(id) => {
            // A tap on a note opens the tools, so it can be edited or deleted.
            if (id !== undefined) annotateOpen = true;
            annotationActions.onSelect(id);
          }}
          onCreate={annotationActions.onCreate}
          onUpdate={annotationActions.onUpdate}
          onDelete={annotationActions.onDelete}
          onUndo={annotationActions.onUndo}
        />
      {/if}
      <MapLegend
        sections={legend}
        bind:expanded={legendOpen}
        toggle={false}
        placement="overlay"
        anchor={legendButton}
      />
      <MapAttribution entries={ready.attribution} placement="overlay" />
    </MapView>
    <!-- Beside the map, not in it: on a wide window it takes its room. -->
    <FeatureDetail
      {details}
      {trap}
      onClose={() => onPick(undefined)}
      actions={annotations !== undefined && annotationActions !== undefined
      ? marks
      : undefined}
    />
    <LayerToggle
      {groups}
      values={visible}
      onChange={(id, on) => onLayers([id], on)}
      onGroup={onLayers}
      bind:open={layersOpen}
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
  <!-- Over the map, or over its notice: its keys work as long as the tab is up. -->
  {@render overlay?.()}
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

  .map[data-annotating] .rules,
  .map[data-annotating] .status {
    display: none;
  }

  .map[data-look="web"] .rules {
    border-radius: var(--wp-radius-sm);
  }

  /* The chip sits between the rules button and the control group. */
  .status {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline: calc(var(--wp-space-300) * 2 + var(--wp-size-target-min));
    z-index: 2;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }

  .status > :global(*) {
    pointer-events: auto;
    max-inline-size: 100%;
  }

  /* What the server refused, under the chip. */
  .problem {
    position: absolute;
    inset-block-start: calc(var(--wp-space-300) * 2 + var(--wp-size-target-min));
    inset-inline: var(--wp-space-300);
    z-index: 3;
    max-inline-size: 28rem;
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
