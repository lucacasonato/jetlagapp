<!--
  Story harness for the map authoring components (DS-11): the editor shell
  with a real map, the editor layer and the four step panels, wired the way
  the editor screen (SCR-04a) wires them. It holds what the screen and its
  draft would: the border parts, the transit selection, the stations, an
  undo and redo history, and the build. Searches, builds and publishing
  answer at once with story data. It is not part of the design system.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import {
    type CameraState,
    type CameraTarget,
    type EditorStation,
    boundsAround,
    type PaddingSides,
    FIT_PADDING,
    insertVertex,
    type MapLayerId,
    moveVertex,
    partsBounds,
    partsOf,
    type Position,
    removeVertex,
    type TransitMode,
  } from "@jetlag/map";
  import Button from "../actions/Button.svelte";
  import { getThemeContext } from "../context/theme.ts";
  import { userText } from "../msg.ts";
  import type { Detent } from "../overlays/detents.ts";
  import {
    type BorderPartMode,
    type BorderPartView,
    type BoundarySearchState,
    BUILD_STEPS,
    type BuildView,
    type DraftSaveState,
    type EditorStep,
    type ExcludeReason,
    publishBlocker,
    type PublishState,
    type StationFilter,
    type StationView,
    type TransitSystemView,
  } from "./map-editor.ts";
  import type { MapHandle } from "./map.ts";
  import { CameraFollow } from "./camera-follow.ts";
  import BorderEditor from "./BorderEditor.svelte";
  import DraftStatus from "./DraftStatus.svelte";
  import MapAttribution from "./MapAttribution.svelte";
  import MapControls from "./MapControls.svelte";
  import MapEditorLayer from "./MapEditorLayer.svelte";
  import MapEditorShell from "./MapEditorShell.svelte";
  import MapView from "./MapView.svelte";
  import StationEditor from "./StationEditor.svelte";
  import TransitPicker from "./TransitPicker.svelte";
  import type { StoryMap } from "../storydata-map.ts";
  import {
    storyBoundaries,
    storyDrawing,
    storyDuplicates,
    storyParts,
    storyReport,
    storyStations,
    storyTransit,
  } from "../storydata-editor.ts";

  type Step = "border" | "transit" | "stations" | "review";

  interface Props {
    map: StoryMap;
    step?: Step;
    saveState?: DraftSaveState;
    /** Border: a part being drawn. */
    drawing?: boolean;
    selectedPart?: string | undefined;
    selectedVertex?: number | undefined;
    search?: BoundarySearchState | undefined;
    /** Transit: the line whose stations are lit. */
    highlighted?: number | undefined;
    transitState?: "loading" | "ready" | "error";
    /** Stations: the station selected, by index. */
    station?: number | undefined;
    placing?: boolean;
    placed?: boolean;
    filter?: StationFilter;
    build?: BuildView["state"];
    withError?: boolean;
    acknowledgedAll?: boolean;
    changelog?: string;
    publishState?: PublishState;
    /** A build runs: its progress arrives every quarter second. */
    progress?: boolean;
  }

  const p: Props = $props();
  // svelte-ignore state_referenced_locally
  const { map } = p;

  const theme = getThemeContext();

  interface Draft {
    readonly parts: readonly BorderPartView[];
    readonly systems: readonly TransitSystemView[];
    readonly modes: readonly TransitMode[];
    readonly stations: readonly StationView[];
  }

  const transit = storyTransit(map);
  // svelte-ignore state_referenced_locally
  let draft = $state<Draft>({
    parts: storyParts(map),
    systems: transit.systems,
    modes: ["rail", "bus", "ferry", "tram", "metro", "light_rail", "monorail", "funicular"],
    stations: storyStations(map),
  });
  let past = $state<Draft[]>([]);
  let future = $state<Draft[]>([]);
  let made = 0;

  function commit(next: Partial<Draft>): void {
    past = [...past, draft];
    future = [];
    draft = { ...draft, ...next };
    if (build.state === "succeeded") build = { state: "stale" };
  }
  function undo(): void {
    const previous = past.at(-1);
    if (previous === undefined) return;
    future = [draft, ...future];
    past = past.slice(0, -1);
    draft = previous;
  }
  function redo(): void {
    const next = future[0];
    if (next === undefined) return;
    past = [...past, draft];
    future = future.slice(1);
    draft = next;
  }

  // svelte-ignore state_referenced_locally
  let step = $state<Step>(p.step ?? "border");
  // svelte-ignore state_referenced_locally
  let saveState = $state<DraftSaveState>(p.saveState ?? "saved");

  // Border.
  // svelte-ignore state_referenced_locally
  let drawMode = $state<BorderPartMode>("add");
  // svelte-ignore state_referenced_locally
  let drawingPoints = $state<Position[]>(p.drawing === true ? storyDrawing(map) : []);
  // svelte-ignore state_referenced_locally
  let drawingOn = $state(p.drawing === true);
  // svelte-ignore state_referenced_locally
  let selectedPart = $state<string | undefined>(p.selectedPart);
  // svelte-ignore state_referenced_locally
  let selectedVertex = $state<number | undefined>(p.selectedVertex);
  // svelte-ignore state_referenced_locally
  let searchState = $state<BoundarySearchState>(p.search ?? "idle");
  // svelte-ignore state_referenced_locally
  let query = $state(p.search === undefined || p.search === "idle" ? "" : "Monaco");
  const boundaries = storyBoundaries(map);
  // svelte-ignore state_referenced_locally
  let previewed = $state<string | undefined>(p.search === "done" ? boundaries[1]!.id : undefined);
  const results = $derived(searchState === "done" ? boundaries : []);

  function updatePart(id: string, change: (part: BorderPartView) => BorderPartView): void {
    commit({ parts: draft.parts.map((part) => (part.id === id ? change(part) : part)) });
  }
  function finishDrawing(ring: readonly Position[] = drawingPoints): void {
    if (ring.length < 3) return;
    const id = `part-new-${made++}`;
    commit({ parts: [...draft.parts, { id, mode: drawMode, ring }] });
    drawingPoints = [];
    drawingOn = false;
    selectedPart = id;
  }

  // Transit.
  // svelte-ignore state_referenced_locally
  let highlighted = $state<string | undefined>(
    p.highlighted === undefined ? undefined : transit.systems[0]?.lines[p.highlighted]?.id,
  );
  const lineColour = $derived(
    new Map(draft.systems.flatMap((s) => s.lines.map((l) => [l.id, l.colour] as const))),
  );
  const lit = $derived(new Set(highlighted === undefined ? [] : transit.stationsOf.get(highlighted) ?? []));
  const stationCount = $derived.by(() => {
    const on = new Set(draft.modes);
    const ids = new Set<string>();
    for (const s of draft.systems) {
      for (const l of s.lines) {
        if (l.included && on.has(l.mode)) for (const id of transit.stationsOf.get(l.id) ?? []) ids.add(id);
      }
    }
    return ids.size;
  });

  // Stations.
  // svelte-ignore state_referenced_locally
  let selectedStation = $state<string | undefined>(
    p.station === undefined ? undefined : draft.stations[p.station]?.id,
  );
  // svelte-ignore state_referenced_locally
  let filter = $state<StationFilter>(p.filter ?? "all");
  let stationQuery = $state("");
  // svelte-ignore state_referenced_locally
  let placing = $state(p.placing === true || p.placed === true);
  // svelte-ignore state_referenced_locally
  let placed = $state<Position | undefined>(
    p.placed === true ? [map.scene.bbox[0] + (map.scene.bbox[2] - map.scene.bbox[0]) * 0.55, map.scene.bbox[1] + (map.scene.bbox[3] - map.scene.bbox[1]) * 0.45] : undefined,
  );
  let picked = $state<ReadonlySet<string>>(new Set());
  const duplicates = $derived(selectedStation === undefined ? [] : storyDuplicates(draft.stations, selectedStation));

  // Review.
  // svelte-ignore state_referenced_locally
  let build = $state<BuildView>(
    p.build === "running"
      ? { state: "running", step: "layers" }
      : p.build === "failed"
      ? { state: "failed", failure: "source.unavailable" }
      : { state: p.build ?? "none" },
  );
  // svelte-ignore state_referenced_locally
  const entries = $derived(build.state === "none" || build.state === "running" ? [] : storyReport(draft.stations, p.withError === true));
  // svelte-ignore state_referenced_locally
  let acknowledged = $state<ReadonlySet<number>>(new Set(p.acknowledgedAll === true ? [0, 1, 2] : []));
  // svelte-ignore state_referenced_locally
  let changelog = $state(p.changelog ?? "");
  // svelte-ignore state_referenced_locally
  let publishState = $state<PublishState>(p.publishState ?? "idle");
  let shown = $state<number>();
  const shownRefs = $derived(new Set(shown === undefined ? [] : entries[shown]?.featureRefs ?? []));

  // The map, framed above the phone sheet: the camera keeps clear of what it covers.
  let covered = $state(0);
  let detent = $state<Detent>();
  let sheetLayout = $state<"side" | "bottom">("bottom");
  const pad = $derived<PaddingSides>({
    top: FIT_PADDING,
    left: FIT_PADDING,
    right: FIT_PADDING,
    bottom: FIT_PADDING + covered,
  });
  // Drawing or placing needs the map: the sheet drops to its header, and
  // comes back when the part or the place is done.
  $effect(() => {
    const busy = (step === "border" && drawingOn) || (step === "stations" && placing && placed === undefined);
    untrack(() => {
      if (busy && sheetLayout === "bottom") detent = "peek";
      else if (!busy && detent === "peek") detent = "medium";
    });
  });

  // The map.
  let handle = $state<MapHandle>();
  let live = $state<CameraState>();
  const visible = $derived<ReadonlySet<MapLayerId>>(
    new Set(step === "transit" ? ["transitLines", "metroLines"] : []),
  );
  const editorStations = $derived<EditorStation[]>(
    step === "border" ? [] : draft.stations.map((s) => ({
      id: s.id,
      at: s.at,
      name: s.name,
      state: s.state,
      highlight: step === "transit" && lit.has(s.id) ? lineColour.get(highlighted ?? "") : undefined,
      issue: step === "transit" ? undefined : s.issue?.severity,
    })),
  );
  // The border step opens on the whole border, above the sheet. Edits do not
  // move the camera; the sheet moving does.
  const startBounds = partsBounds(untrack(() => draft.parts));
  // Framed above the sheet where it rests; the sheet lowering for drawing or
  // placing must not move the map under the pen.
  let framePad = $state<PaddingSides | undefined>();
  /** Framed once while not drawing: from then on drawing freezes the frame. */
  let framedCalm = false;
  $effect(() => {
    const next = pad;
    const busy = (step === "border" && drawingOn) || (step === "stations" && placing && placed === undefined);
    if (!busy) framedCalm = true;
    if (!busy || !framedCalm) framePad = next;
  });
  // A build's progress arriving remakes what the editor shows, as the
  // screen's model does on every poll. The frame is the same each time, so
  // the map must not move: and once the person zoomed, never by itself.
  let ticks = $state(0);
  $effect(() => {
    if (p.progress !== true) return;
    const timer = setInterval(() => {
      ticks++;
      build = { state: "running", step: BUILD_STEPS[ticks % BUILD_STEPS.length] };
    }, 250);
    return () => clearInterval(timer);
  });
  const follow = new CameraFollow();
  const camera = $derived.by((): CameraTarget | undefined => {
    void ticks;
    if (step !== "border" || startBounds === undefined) return undefined;
    return follow.target({ bounds: startBounds, padding: framePad ?? pad });
  });
  const pickedOnMap = $derived<ReadonlySet<string>>(
    step === "review" ? shownRefs : step === "stations" ? picked : new Set(),
  );

  function show(index: number): void {
    shown = index;
    const refs = entries[index]?.featureRefs ?? [];
    const points = draft.stations.filter((s) => refs.includes(s.id)).map((s) => s.at);
    const part = draft.parts.find((x) => refs.includes(x.id));
    const b = partsBounds(part !== undefined ? [part] : [{ ring: points }]);
    if (b !== undefined) handle?.moveTo({ bounds: b, padding: { ...pad, top: pad.top * 3 } });
  }

  // A selected station flies into the map above the sheet. A part flies there
  // when it is picked in the list (not when drawn or pressed on the map, where
  // it already is in view).
  $effect(() => {
    const view = handle;
    const s = step === "stations" ? draft.stations.find((x) => x.id === selectedStation) : undefined;
    if (view !== undefined && s !== undefined) view.moveTo({ bounds: boundsAround(s.at, 300), padding: pad });
  });
  function flyToPart(id: string | undefined): void {
    const part = draft.parts.find((x) => x.id === id);
    const b = part === undefined ? undefined : partsBounds([part]);
    if (b !== undefined) handle?.moveTo({ bounds: b, padding: pad });
  }

  const blocker = $derived(publishBlocker({ build, entries, acknowledged, changelog }));

  const steps = $derived<EditorStep[]>([
    { id: "border", label: { key: "maps.editor.step.border" }, status: "ok" },
    { id: "transit", label: { key: "maps.editor.step.transit" }, status: "ok" },
    {
      id: "stations",
      label: { key: "maps.editor.step.stations" },
      status: "warning",
      badge: draft.stations.filter((s) => s.issue !== undefined).length,
    },
    {
      id: "review",
      label: { key: "maps.editor.step.review" },
      status: entries.some((e) => e.severity === "error") ? "error" : entries.length > 0 ? "warning" : "none",
    },
  ]);

  const tool = $derived<"select" | "draw" | "place">(
    step === "border" && drawingOn
      ? "draw"
      : step === "stations" && placing && placed === undefined
      ? "place"
      : "select",
  );
</script>

<div
  class="demo"
  data-editor-demo
  data-step={step}
  data-parts={draft.parts.length}
  data-part-corners={draft.parts.map((x) => x.ring.length).join(",")}
  data-selected-part={selectedPart}
  data-selected-vertex={selectedVertex}
  data-drawing={drawingPoints.length}
  data-selected-station={selectedStation}
  data-history={`${past.length}/${future.length}`}
  data-station-states={draft.stations.filter((s) => s.state === "excluded").length}
  data-highlighted={highlighted}
  data-ticks={ticks}
>
  <MapEditorShell
    title={userText("Monaco")}
    {steps}
    current={step}
    {saveState}
    bind:detent
    bind:coveredBottom={covered}
    bind:sheetLayout
    savedAt={Temporal.Instant.from("2026-12-24T12:03:00Z")}
    canUndo={past.length > 0}
    canRedo={future.length > 0}
    onStep={(id) => (step = id as Step)}
    onUndo={undo}
    onRedo={redo}
    onBack={() => {}}
    onTakeOver={() => (saveState = "saved")}
    onReload={() => (saveState = "saved")}
  >
    {#snippet actions()}
      {#if theme.look === "web"}
        <Button
          variant="primary"
          label={{ key: "maps.editor.publish.button" }}
          disabled={blocker !== undefined}
          disabledReason={blocker}
          onPress={() => (publishState = "published")}
        />
      {/if}
    {/snippet}
    {#snippet canvas()}
      <MapView scene={map.scene} basemap={map.basemap} {visible} {camera} bind:handle onCamera={(c) => (live = c)} onGesture={() => follow.moved()}>
        <MapEditorLayer
          parts={step === "border" || step === "review" ? draft.parts : []}
          {selectedPart}
          {selectedVertex}
          editBorder={step === "border"}
          {tool}
          {drawMode}
          bind:drawing={drawingPoints}
          preview={step === "border" ? boundaries.find((b) => b.id === previewed)?.geometry : undefined}
          stations={editorStations}
          {selectedStation}
          picked={pickedOnMap}
          onSelectPart={(id) => (selectedPart = id)}
          onSelectVertex={(i) => (selectedVertex = i)}
          onMoveVertex={(id, i, at) => updatePart(id, (x) => ({ ...x, ring: moveVertex(x.ring, i, at) }))}
          onInsertVertex={(id, after, at) => updatePart(id, (x) => ({ ...x, ring: insertVertex(x.ring, after, at) }))}
          onRemoveVertex={(id, i) => updatePart(id, (x) => ({ ...x, ring: removeVertex(x.ring, i) }))}
          onDrawn={(ring) => finishDrawing(ring)}
          onSelectStation={(id) => {
            if (step === "stations") selectedStation = id;
          }}
          onPlace={(at) => (placed = at)}
        />
        <MapControls
          controls={theme.look === "web" ? ["zoom", "compass", "fit"] : ["compass", "fit"]}
          bearing={live?.bearing ?? 0}
          onZoomIn={() => {
            follow.moved();
            handle?.zoomIn();
          }}
          onZoomOut={() => {
            follow.moved();
            handle?.zoomOut();
          }}
          onCompass={() => handle?.resetNorth()}
          onFit={() => handle?.fit()}
        />
        <MapAttribution entries={map.attribution} placement="overlay" />
      </MapView>
    {/snippet}
    {#snippet panel()}
      {#if step === "border"}
        <BorderEditor
          parts={draft.parts}
          {selectedPart}
          {selectedVertex}
          drawing={drawingOn ? { mode: drawMode, corners: drawingPoints.length } : undefined}
          recommendedM2={[25_000_000, 250_000_000]}
          {query}
          {searchState}
          {results}
          {previewed}
          onDraw={(mode) => {
            drawMode = mode;
            drawingOn = true;
            drawingPoints = [];
            selectedVertex = undefined;
          }}
          onUndoCorner={() => (drawingPoints = drawingPoints.slice(0, -1))}
          onCancelDrawing={() => {
            drawingOn = false;
            drawingPoints = [];
          }}
          onFinishDrawing={() => finishDrawing()}
          onSearch={(q) => {
            query = q;
            searchState = q.trim() === "" ? "idle" : "done";
          }}
          onPreview={(id) => (previewed = id)}
          onImport={(id, mode) => {
            const b = boundaries.find((x) => x.id === id);
            if (b === undefined) return;
            const added = partsOf(b.geometry, mode, (i) => `${id}-${made++}-${i}`).map((x) => ({ ...x, name: b.name }));
            commit({ parts: [...draft.parts, ...added] });
            previewed = undefined;
          }}
          onSelectPart={(id) => {
            selectedPart = id;
            selectedVertex = undefined;
            flyToPart(id);
          }}
          onSetMode={(id, mode) => updatePart(id, (x) => ({ ...x, mode }))}
          onDeletePart={(id) => {
            commit({ parts: draft.parts.filter((x) => x.id !== id) });
            if (selectedPart === id) selectedPart = undefined;
          }}
          onSelectVertex={(i) => (selectedVertex = i)}
          onInsertVertex={(id, after) => updatePart(id, (x) => ({ ...x, ring: insertVertex(x.ring, after) }))}
          onRemoveVertex={(id, i) => updatePart(id, (x) => ({ ...x, ring: removeVertex(x.ring, i) }))}
        />
      {:else if step === "transit"}
        <TransitPicker
          systems={draft.systems}
          modes={draft.modes}
          state={p.transitState ?? "ready"}
          {stationCount}
          recommended={[30, 100]}
          {highlighted}
          onMode={(mode, on) =>
            commit({ modes: on ? [...draft.modes, mode] : draft.modes.filter((m) => m !== mode) })}
          onSystem={(id, included) =>
            commit({
              systems: draft.systems.map((s) =>
                s.id === id ? { ...s, lines: s.lines.map((l) => ({ ...l, included })) } : s
              ),
            })}
          onLine={(systemId, lineId, included) =>
            commit({
              systems: draft.systems.map((s) =>
                s.id === systemId ? { ...s, lines: s.lines.map((l) => (l.id === lineId ? { ...l, included } : l)) } : s
              ),
            })}
          onHighlight={(id) => (highlighted = id)}
        />
      {:else if step === "stations"}
        <StationEditor
          stations={draft.stations}
          selected={selectedStation}
          {filter}
          query={stationQuery}
          {placing}
          {placed}
          {duplicates}
          {picked}
          onSelect={(id) => {
            selectedStation = id;
            picked = new Set();
          }}
          onRename={(id, name) =>
            commit({ stations: draft.stations.map((s) => (s.id === id ? { ...s, name, issue: undefined } : s)) })}
          onInclude={(id, included, reason?: ExcludeReason) =>
            commit({
              stations: draft.stations.map((s) =>
                s.id === id ? { ...s, state: included ? (s.id.startsWith("manual:") ? "added" : "included") : "excluded", reason } : s
              ),
            })}
          onPick={(id, on) => {
            const next = new Set(picked);
            if (on) next.add(id);
            else next.delete(id);
            picked = next;
          }}
          onMerge={(into, ids) => {
            commit({
              stations: draft.stations.filter((s) => !ids.includes(s.id)).map((s) =>
                s.id === into ? { ...s, issue: undefined } : s
              ),
            });
            picked = new Set();
          }}
          onStartPlacing={() => {
            placing = true;
            selectedStation = undefined;
          }}
          onCancelPlacing={() => {
            placing = false;
            placed = undefined;
          }}
          onAdd={({ name, modes }) => {
            if (placed === undefined) return;
            const id = `manual:new-${made++}`;
            commit({ stations: [...draft.stations, { id, name, at: placed, state: "added", modes }] });
            placing = false;
            placed = undefined;
            selectedStation = id;
          }}
          onFilter={(f) => (filter = f)}
          onQuery={(q) => (stationQuery = q)}
        />
      {:else}
        <DraftStatus
          {build}
          {entries}
          {acknowledged}
          {shown}
          {changelog}
          {publishState}
          publishedVersion={5}
          onBuild={() => (build = { state: "succeeded" })}
          onShow={show}
          onFix={() => (build = { state: "stale" })}
          onAcknowledge={(i, on) => {
            const next = new Set(acknowledged);
            if (on) next.add(i);
            else next.delete(i);
            acknowledged = next;
          }}
          onChangelog={(text) => (changelog = text)}
          onPublish={() => (publishState = "published")}
        />
      {/if}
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
</style>
