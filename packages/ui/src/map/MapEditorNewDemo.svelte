<!--
  Story harness for a new map in the editor (SCR-04c, 02 §2.2): no build yet,
  so the map is the hosted world map (OpenFreeMap's OpenMapTiles tiles in our
  flavour), with its credits. The border step finds a place (story data: the
  Monaco boundaries) or draws one, and "Build draft" says why it cannot go
  until there is a border. It holds what the screen would; it is not part of
  the design system.
-->
<script lang="ts">
  import {
    type CameraState,
    type CameraTarget,
    FIT_PADDING,
    hostedBasemap,
    hostedCredits,
    type MapScene,
    partsBounds,
    partsOf,
    type Position,
  } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import Text from "../foundations/Text.svelte";
  import { getThemeContext } from "../context/theme.ts";
  import { userText } from "../msg.ts";
  import type { Detent } from "../overlays/detents.ts";
  import type {
    BorderPartMode,
    BorderPartView,
    BoundarySearchState,
    EditorStep,
  } from "./map-editor.ts";
  import type { MapAttributionEntry, MapHandle } from "./map.ts";
  import BorderEditor from "./BorderEditor.svelte";
  import MapAttribution from "./MapAttribution.svelte";
  import MapControls from "./MapControls.svelte";
  import MapEditorLayer from "./MapEditorLayer.svelte";
  import MapEditorShell from "./MapEditorShell.svelte";
  import MapView from "./MapView.svelte";
  import type { StoryMap } from "../storydata-map.ts";
  import { storyBoundaries } from "../storydata-editor.ts";

  interface Props {
    map: StoryMap;
    /** The search has answered "Monaco". */
    searched?: boolean;
  }

  const { map, searched = false }: Props = $props();
  const theme = getThemeContext();

  /** OpenFreeMap: the tests answer its requests with stubs. */
  const HOSTED = "https://tiles.openfreemap.org/planet";
  const basemap = hostedBasemap(HOSTED);
  const attribution: MapAttributionEntry[] = hostedCredits(HOSTED);
  const WORLD = [-170, -58, 178, 75] as const;
  const none = { type: "FeatureCollection" as const, features: [] };
  // svelte-ignore state_referenced_locally
  const scene: MapScene = {
    ...map.scene,
    bbox: WORLD,
    border: none,
    exclusions: none,
    stations: none,
    pois: none,
    divisions: none,
    transit: none,
    metro: none,
    lines: [],
    stationLines: new Map(),
  };

  // svelte-ignore state_referenced_locally
  const boundaries = storyBoundaries(map);
  let parts = $state<BorderPartView[]>([]);
  // svelte-ignore state_referenced_locally
  let searchState = $state<BoundarySearchState>(searched ? "done" : "idle");
  // svelte-ignore state_referenced_locally
  let query = $state(searched ? "Monaco" : "");
  // svelte-ignore state_referenced_locally
  let previewed = $state<string | undefined>(searched ? boundaries[0]!.id : undefined);
  const results = $derived(searchState === "done" ? boundaries : []);
  let drawMode = $state<BorderPartMode>("add");
  let drawing = $state<Position[]>([]);
  let drawingOn = $state(false);
  let selectedPart = $state<string>();
  let made = 0;

  let covered = $state(0);
  let detent = $state<Detent>();
  let handle = $state<MapHandle>();
  let live = $state<CameraState>();
  const pad = $derived({ top: FIT_PADDING, left: FIT_PADDING, right: FIT_PADDING, bottom: FIT_PADDING + covered });
  const shown = $derived(boundaries.find((b) => b.id === previewed));
  const camera = $derived.by((): CameraTarget => {
    const around = partsBounds(parts) ??
      (shown === undefined ? undefined : partsBounds([{ ring: shown.geometry.flatMap((p) => p[0] ?? []) }]));
    return { bounds: around ?? WORLD, padding: pad };
  });

  const blocker = $derived(parts.length === 0 ? { key: "maps.editor.basics.needs.border" } : undefined);

  const steps = $derived<EditorStep[]>([
    { id: "basics", label: { key: "maps.editor.step.basics" }, status: "ok" },
    { id: "border", label: { key: "maps.editor.step.border" }, status: parts.length === 0 ? "none" : "ok" },
    { id: "exclusions", label: { key: "maps.editor.step.exclusions" } },
    { id: "transit", label: { key: "maps.editor.step.transit" } },
    { id: "stations", label: { key: "maps.editor.step.stations" } },
    { id: "review", label: { key: "maps.editor.step.review" } },
  ]);

  let last = $state("");
</script>

<div class="demo" data-editor-new-demo data-parts={parts.length} data-last={last}>
  <MapEditorShell
    title={userText("Monaco")}
    {steps}
    current="border"
    bind:detent
    bind:coveredBottom={covered}
    onBack={() => {}}
  >
    {#snippet canvas()}
      <MapView {scene} {basemap} visible={new Set()} {camera} bind:handle onCamera={(c) => (live = c)}>
        <MapEditorLayer
          {parts}
          {selectedPart}
          editBorder
          tool={drawingOn ? "draw" : "select"}
          {drawMode}
          bind:drawing
          preview={shown?.geometry}
          onSelectPart={(id) => (selectedPart = id)}
          onDrawn={(ring) => {
            parts = [...parts, { id: `part-${made++}`, mode: drawMode, ring }];
            drawingOn = false;
            drawing = [];
          }}
        />
        <MapControls
          controls={theme.look === "web" ? ["zoom", "compass", "fit"] : ["compass", "fit"]}
          bearing={live?.bearing ?? 0}
          onZoomIn={() => handle?.zoomIn()}
          onZoomOut={() => handle?.zoomOut()}
          onCompass={() => handle?.resetNorth()}
          onFit={() => handle?.fit()}
        />
        <MapAttribution entries={attribution} placement="overlay" />
      </MapView>
    {/snippet}
    {#snippet panel()}
      <BorderEditor
        {parts}
        {selectedPart}
        drawing={drawingOn ? { mode: drawMode, corners: drawing.length } : undefined}
        {query}
        {searchState}
        {results}
        {previewed}
        onDraw={(mode) => {
          drawMode = mode;
          drawingOn = true;
          drawing = [];
        }}
        onUndoCorner={() => (drawing = drawing.slice(0, -1))}
        onCancelDrawing={() => {
          drawingOn = false;
          drawing = [];
        }}
        onSearch={(q) => {
          query = q;
          searchState = q.trim() === "" ? "idle" : "done";
          previewed = q.trim() === "" ? undefined : boundaries[0]?.id;
        }}
        onPreview={(id) => (previewed = id)}
        onImport={(id, mode) => {
          const b = boundaries.find((x) => x.id === id);
          if (b === undefined) return;
          parts = [...parts, ...partsOf(b.geometry, mode, (i) => `${id}-${made++}-${i}`).map((x) => ({ ...x, name: b.name }))];
          previewed = undefined;
          searchState = "idle";
        }}
        onSelectPart={(id) => (selectedPart = id)}
        onDeletePart={(id) => (parts = parts.filter((x) => x.id !== id))}
      />
      <div class="build" data-build-next data-blocked={blocker === undefined ? undefined : true}>
        <Text msg={blocker ?? { key: "maps.editor.buildFirst.body" }} role="footnote" tone="secondary" />
        <Button
          variant="primary"
          icon="ui.check"
          label={{ key: "maps.editor.build.start" }}
          disabled={blocker !== undefined}
          disabledReason={blocker}
          onPress={() => (last = "build")}
        />
      </div>
    {/snippet}
  </MapEditorShell>
</div>

<style>
  .demo {
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 46rem;
    max-block-size: calc(100dvh - 2rem);
    min-block-size: 34rem;
    overflow: hidden;
    border-radius: var(--wp-radius-md);
  }

  .build {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-300);
  }
</style>
