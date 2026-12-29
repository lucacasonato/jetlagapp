<!--
  The map editor (03 §4.1, M3; wireframe 03 §2.9.10): the DS-11 shell with
  the map and one panel per step. Basics, Borders, Exclusions, Transit,
  Stations and Review; Places and Divisions come with SCR-04b.

  A view: the draft comes in as props and every change goes out as a
  callback. What the panels have open (the step, what is selected, the part
  being drawn, the station being placed, the changelog being written) stays
  here. On a wide window the panel is a side panel beside the map; on a phone
  it is a bottom sheet that drops to its header while drawing or placing, and
  the review step keeps Publish at the bottom.

  A new map has no build, so the map under it is the hosted world map
  (02 §2.2): the author finds a place or draws the border on it, then builds.
  "Build draft" is always there and says what is missing while it cannot go.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import {
    areaM2,
    borderResult,
    boundsAround,
    type CameraState,
    type CameraTarget,
    type EditorStation,
    FIT_PADDING,
    insertVertex,
    type MapLayerId,
    moveVertex,
    type MultiPoly,
    type PaddingSides,
    partsBounds,
    type Position,
    removeVertex,
  } from "@jetlag/map";
  import {
    Banner,
    BorderEditor,
    Button,
    type BorderPartMode,
    type Detent,
    DraftStatus,
    type EditorStep,
    ExclusionEditor,
    type ExclusionView,
    MapAttribution,
    MapBasics,
    MapControls,
    MapEditorLayer,
    MapEditorShell,
    type MapHandle,
    MapView,
    MAX_CHANGELOG_CHARS,
    publishBlocker,
    type StationFilter,
    StationEditor,
    Icon,
    Text,
    type TextContent,
    TransitPicker,
    userText,
    useLook,
    getMessagesContext,
    type ValidationEntry,
  } from "@jetlag/ui";
  import { MAP_LAYER_IDS } from "@jetlag/rules";
  import {
    EDITOR_STEPS,
    type EditorStepId,
    type MapEditorViewActions,
    type MapEditorViewModel,
  } from "./map-editor.ts";
  import { WIDE_QUERY } from "./onboarding-frame.ts";

  interface Props {
    model: MapEditorViewModel;
    actions: MapEditorViewActions;
    /** The step to open on. */
    initialStep?: EditorStepId;
  }

  const { model, actions: act, initialStep }: Props = $props();
  const look = useLook();
  const messages = getMessagesContext();
  // Publish and Versions sit in the bar of a wide window. On a phone the
  // review step keeps Publish at the bottom of its sheet.
  const wide = new MediaQuery(WIDE_QUERY, false);

  // svelte-ignore state_referenced_locally
  let step = $state<EditorStepId>(initialStep ?? (model.parts.length === 0 ? "basics" : "border"));
  let made = 0;
  const newId = (prefix: string) => `${prefix}-${Temporal.Now.instant().epochMilliseconds.toString(36)}-${made++}`;

  // ---- Border and exclusions ----
  let drawMode = $state<BorderPartMode>("add");
  let drawing = $state<Position[]>([]);
  let drawingOn = $state(false);
  let selectedPart = $state<string>();
  let selectedVertex = $state<number>();
  let selectedZone = $state<string>();

  const zoneParts = $derived(model.exclusions.map((z) => ({ id: z.id, mode: "subtract" as const, ring: z.ring })));

  // ---- The place search ----
  /** The found place drawn on the map, dashed, before it is added. */
  let previewed = $state<string>();
  /** The place the map frames: the first one of the newest results. */
  let framedPlace = $state<MultiPoly>();
  // New results: the first is shown, and the map goes to it.
  $effect(() => {
    const first = model.placeSearch === "done" ? model.places[0] : undefined;
    untrack(() => {
      previewed = first?.id;
      if (first !== undefined) framedPlace = first.geometry;
    });
  });

  function stopDrawing(): void {
    drawingOn = false;
    drawing = [];
  }

  function finish(ring: readonly Position[] = drawing): void {
    if (ring.length < 3) return;
    if (step === "exclusions") {
      const id = newId("zone");
      act.setExclusions([...model.exclusions, { id, ring }]);
      selectedZone = id;
    } else {
      const id = newId("part");
      act.setBorder([...model.parts, { id, mode: drawMode, ring }]);
      selectedPart = id;
    }
    selectedVertex = undefined;
    stopDrawing();
  }

  function changeRing(id: string, change: (ring: readonly Position[]) => readonly Position[]): void {
    if (step === "exclusions") {
      act.setExclusions(model.exclusions.map((z) => (z.id === id ? { ...z, ring: change(z.ring) } : z)));
    } else {
      act.setBorder(model.parts.map((p) => (p.id === id ? { ...p, ring: change(p.ring) } : p)));
    }
  }

  // ---- Transit ----
  let highlighted = $state<string>();
  const lineColour = $derived(new Map(model.systems.flatMap((s) => s.lines.map((l) => [l.id, l.colour] as const))));
  const lineStations = $derived(
    new Set(highlighted === undefined ? [] : model.lineStations.get(highlighted) ?? []),
  );

  // ---- Stations ----
  let selectedStation = $state<string>();
  let filter = $state<StationFilter>("all");
  let stationQuery = $state("");
  let placing = $state(false);
  let placed = $state<Position>();
  let picked = $state<ReadonlySet<string>>(new Set());
  const duplicates = $derived(selectedStation === undefined ? [] : act.duplicatesOf(selectedStation));

  // ---- Review ----
  let acknowledged = $state<ReadonlySet<number>>(new Set());
  let changelog = $state("");
  let shown = $state<number>();
  // A different report asks for its warnings again. The same report read
  // again (the build is followed after every save) keeps what was read.
  const reportKey = $derived(
    model.entries.map((e) => `${e.severity}:${e.code}:${JSON.stringify(e.params)}`).join("|"),
  );
  $effect(() => {
    void reportKey;
    untrack(() => {
      acknowledged = new Set();
      shown = undefined;
    });
  });
  const blocker = $derived(publishBlocker({ build: model.build, entries: model.entries, acknowledged, changelog }));
  /** Warnings not read yet: the Review step's badge. */
  const openWarnings = $derived(
    model.entries.filter((e, i) => e.severity === "warning" && !acknowledged.has(i)).length,
  );
  const LAYERS: ReadonlySet<string> = new Set(MAP_LAYER_IDS);
  /** What a check is about, where it names a layer ("Museums"). */
  const subjectOf = (entry: ValidationEntry): TextContent | undefined => {
    const category = entry.params["category"];
    return typeof category === "string" && LAYERS.has(category)
      ? { key: `maps.editor.layerName.${category}` }
      : undefined;
  };

  // A build's map arriving frames the border again.
  $effect(() => {
    void model.scene;
    const view = handle;
    untrack(() => {
      if (view !== undefined && !busy && camera !== undefined) view.moveTo(camera, false);
    });
  });

  // The map frames the border again when its area changes size (the side
  // panel docking, the window, a phone turning), unless the author is drawing.
  let canvasHost = $state<HTMLElement>();
  $effect(() => {
    const host = canvasHost;
    if (host === undefined) return;
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const size = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
      if (size === last) return;
      last = size;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const target = untrack(() => camera);
        if (!untrack(() => busy) && target !== undefined) handle?.moveTo(target, false);
      }, 150);
    });
    observer.observe(host);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  });

  // ---- The map ----
  let handle = $state<MapHandle>();
  let live = $state<CameraState>();
  let covered = $state(0);
  let detent = $state<Detent>();
  const pad = $derived<PaddingSides>({
    top: FIT_PADDING,
    left: FIT_PADDING,
    right: FIT_PADDING,
    bottom: FIT_PADDING + covered,
  });
  const busy = $derived(
    ((step === "border" || step === "exclusions") && drawingOn) || (step === "stations" && placing && placed === undefined),
  );
  // Drawing or placing needs the map: on a phone the bottom sheet drops to
  // its header (a drawing bar over the map has Done and Cancel) and comes back
  // after. A side panel stays open: it sits beside the map, not over it.
  let sheetLayout = $state<"side" | "bottom">("bottom");
  let lowered = false;
  $effect(() => {
    const now = busy;
    const bottom = sheetLayout === "bottom";
    untrack(() => {
      if (now && bottom && detent !== "peek") {
        detent = "peek";
        lowered = true;
      } else if (!now && lowered) {
        detent = "medium";
        lowered = false;
      }
    });
  });
  /** The phone's drawing bar: the bottom sheet is down while drawing. */
  const drawBar = $derived((step === "border" || step === "exclusions") && drawingOn && sheetLayout === "bottom");
  /** The area of the corners placed so far. */
  const drawingArea = $derived(drawing.length >= 3 ? areaM2(borderResult([{ id: "drawing", mode: "add", ring: drawing }])) : undefined);
  // Framed once where the sheet rests; drawing must not move the map under the pen.
  let framePad = $state<PaddingSides>();
  $effect(() => {
    const next = pad;
    if (!busy) framePad = next;
  });
  // Before there is a border, the map frames the first place the search found.
  const startBounds = $derived(
    partsBounds(model.parts) ??
      (framedPlace === undefined ? undefined : partsBounds([{ ring: framedPlace.flatMap((poly) => poly[0] ?? []) }])) ??
      undefined,
  );
  const camera = $derived<CameraTarget | undefined>(
    startBounds === undefined
      ? { bounds: model.scene.bbox, padding: framePad ?? pad }
      : { bounds: startBounds, padding: framePad ?? pad },
  );

  const visible = $derived<ReadonlySet<MapLayerId>>(new Set(step === "transit" ? ["transitLines", "metroLines"] : []));
  const shownRefs = $derived(new Set(shown === undefined ? [] : model.entries[shown]?.featureRefs ?? []));
  const editorStations = $derived<EditorStation[]>(
    step === "basics" || step === "border" || step === "exclusions"
      ? []
      : model.stations.map((s) => ({
        id: s.id,
        at: s.at,
        name: s.name,
        state: s.state,
        highlight: step === "transit" && highlighted !== undefined && lineStations.has(s.id)
          ? lineColour.get(highlighted)
          : undefined,
        issue: step === "transit" ? undefined : s.issue?.severity,
      })),
  );
  const layerParts = $derived(
    step === "exclusions" ? [...model.parts, ...zoneParts] : step === "border" || step === "review" || step === "basics" ? model.parts : [],
  );
  const tool = $derived<"select" | "draw" | "place">(
    (step === "border" || step === "exclusions") && drawingOn
      ? "draw"
      : step === "stations" && placing && placed === undefined
      ? "place"
      : "select",
  );

  // A station picked in the list flies into view above the sheet.
  $effect(() => {
    const view = handle;
    const s = step === "stations" ? model.stations.find((x) => x.id === selectedStation) : undefined;
    if (view !== undefined && s !== undefined) untrack(() => view.moveTo({ bounds: boundsAround(s.at, 300), padding: pad }));
  });

  function flyTo(ring: readonly Position[] | undefined): void {
    const b = ring === undefined ? undefined : partsBounds([{ ring }]);
    if (b !== undefined) handle?.moveTo({ bounds: b, padding: pad });
  }

  function show(index: number): void {
    shown = index;
    const refs = model.entries[index]?.featureRefs ?? [];
    const points = model.stations.filter((s) => refs.includes(s.id)).map((s) => s.at);
    if (points.length > 0) flyTo(points);
  }

  const steps = $derived<EditorStep[]>([
    {
      id: "basics",
      label: { key: "maps.editor.step.basics" },
      status: model.missing.some((m) => m !== "border") ? "warning" : "ok",
    },
    { id: "border", label: { key: "maps.editor.step.border" }, status: model.parts.length === 0 ? "none" : "ok" },
    { id: "exclusions", label: { key: "maps.editor.step.exclusions" }, status: model.exclusions.length === 0 ? "none" : "ok" },
    { id: "transit", label: { key: "maps.editor.step.transit" }, status: model.hasMap ? "ok" : "none" },
    {
      id: "stations",
      label: { key: "maps.editor.step.stations" },
      status: !model.hasMap ? "none" : model.stations.some((s) => s.issue !== undefined) ? "warning" : "ok",
      badge: model.stations.filter((s) => s.issue !== undefined).length || undefined,
    },
    {
      id: "review",
      label: { key: "maps.editor.step.review" },
      status: model.entries.some((e) => e.severity === "error")
        ? "error"
        : model.build.state === "succeeded"
        ? model.entries.some((e) => e.severity === "warning") ? "warning" : "ok"
        : "none",
      badge: openWarnings || undefined,
    },
  ]);

  function go(id: string): void {
    if (!(EDITOR_STEPS as readonly string[]).includes(id)) return;
    step = id as EditorStepId;
    stopDrawing();
    placing = false;
    placed = undefined;
    highlighted = undefined;
  }

  const readOnly = $derived(model.saveState === "readOnly");
  const needsBuild = $derived(!model.hasMap && (step === "transit" || step === "stations"));
</script>

{#snippet buildButton()}
  <Button
    variant="primary"
    icon="ui.check"
    label={{ key: "maps.editor.build.start" }}
    disabled={model.buildBlocker !== undefined}
    disabledReason={model.buildBlocker}
    loading={model.building || model.mapLoading}
    onPress={act.build}
  />
{/snippet}

{#snippet buildFirst()}
  <div class="build-first" data-build-first>
    <Banner
      tone="info"
      title={{ key: model.buildBlocker !== undefined ? "maps.editor.buildFirst.incompleteTitle" : "maps.editor.buildFirst.title" }}
      body={model.buildBlocker ?? { key: "maps.editor.buildFirst.body" }}
    />
    {@render buildButton()}
  </div>
{/snippet}

<!-- The border step's way on: build the draft, or why not yet. -->
{#snippet buildNext()}
  <div class="build-first" data-build-next data-blocked={model.buildBlocker === undefined ? undefined : true}>
    <Text
      msg={model.buildBlocker ?? { key: "maps.editor.buildFirst.body" }}
      role="footnote"
      tone="secondary"
    />
    {@render buildButton()}
  </div>
{/snippet}

<div
  class="editor"
  data-testid="map-editor"
  data-step={step}
  data-parts={model.parts.length}
  data-zones={model.exclusions.length}
  data-stations={model.stations.length}
  data-build={model.build.state}
  data-save={model.saveState}
>
  <MapEditorShell
    title={userText(model.title)}
    {steps}
    current={step}
    saveState={model.saveState}
    savedAt={model.savedAt}
    canUndo={model.canUndo}
    canRedo={model.canRedo}
    bind:detent
    bind:coveredBottom={covered}
    bind:sheetLayout
    onStep={go}
    onUndo={act.undo}
    onRedo={act.redo}
    onBack={act.back}
    onTakeOver={act.takeOver}
    onReload={act.reload}
  >
    {#snippet actions()}
      {#if wide.current}
        <Button variant="tertiary" label={{ key: "maps.editor.versions" }} onPress={() => act.openVersions()} />
        {#if blocker !== undefined}
          <span class="reason" data-header-blocker>
            <Text msg={blocker} role="footnote" tone="secondary" maxLines={2} />
          </span>
        {/if}
        <Button
          variant="primary"
          label={{ key: "maps.editor.publish.button" }}
          disabled={blocker !== undefined || model.publishState === "publishing"}
          disabledReason={blocker}
          loading={model.publishState === "publishing"}
          onPress={() => (step === "review" ? act.publish(changelog, acknowledged) : go("review"))}
        />
      {/if}
    {/snippet}
    {#snippet canvas()}
      <div class="canvas" bind:this={canvasHost}>
      {#if model.basemapFallback}
        <p class="not-built" data-basemap-fallback>
          <Text msg={{ key: "maps.editor.map.fallback" }} role="footnote" tone="inherit" />
        </p>
      {:else if !model.hasMap}
        <p class="not-built" data-not-built>
          <Text msg={{ key: "maps.editor.map.notBuilt" }} role="footnote" tone="inherit" />
        </p>
      {/if}
      {#if drawBar}
        <div class="draw-bar" data-draw-bar role="group" aria-label={messages.resolve({ key: "maps.editor.border.drawBar" })}>
          <span class="draw-count">
            <Text
              msg={step === "exclusions"
                ? { key: "maps.editor.exclusions.drawing", params: { count: drawing.length } }
                : { key: `maps.editor.border.drawing.${drawMode}`, params: { count: drawing.length } }}
              role="footnote"
              tone="inherit"
              maxLines={1}
            />
          </span>
          <Button variant="tertiary" size="md" label={{ key: "maps.editor.cancel" }} onPress={stopDrawing} />
          <Button
            variant="primary"
            size="md"
            icon="ui.check"
            label={{ key: "maps.editor.border.finish" }}
            disabled={drawing.length < 3}
            disabledReason={{ key: "maps.editor.border.finishNeeds" }}
            onPress={() => finish()}
          />
        </div>
      {/if}
      <MapView
        scene={model.scene}
        basemap={model.basemap}
        {visible}
        {camera}
        bind:handle
        onCamera={(c) => (live = c)}
      >
        <MapEditorLayer
          parts={layerParts}
          selectedPart={step === "exclusions" ? selectedZone : selectedPart}
          {selectedVertex}
          preview={step === "border" ? model.places.find((p) => p.id === previewed)?.geometry : undefined}
          editBorder={step === "border" || step === "exclusions"}
          tool={readOnly ? undefined : tool}
          drawMode={step === "exclusions" ? "subtract" : drawMode}
          bind:drawing
          stations={editorStations}
          {selectedStation}
          picked={step === "review" ? shownRefs : step === "stations" ? picked : new Set()}
          onSelectPart={(id) => {
            if (step === "exclusions") {
              if (id === undefined || model.exclusions.some((z) => z.id === id)) selectedZone = id;
            } else if (step === "border") selectedPart = id;
            selectedVertex = undefined;
          }}
          onSelectVertex={(i) => (selectedVertex = i)}
          onMoveVertex={(id, i, at) => changeRing(id, (r) => moveVertex(r, i, at))}
          onInsertVertex={(id, after, at) => changeRing(id, (r) => insertVertex(r, after, at))}
          onRemoveVertex={(id, i) => changeRing(id, (r) => removeVertex(r, i))}
          onDrawn={(ring) => finish(ring)}
          onSelectStation={(id) => {
            if (step === "stations") selectedStation = id;
          }}
          onPlace={(at) => (placed = at)}
        />
        <MapControls
          controls={look.value === "web" ? ["zoom", "compass", "fit"] : ["compass", "fit"]}
          bearing={live?.bearing ?? 0}
          onZoomIn={() => handle?.zoomIn()}
          onZoomOut={() => handle?.zoomOut()}
          onCompass={() => handle?.resetNorth()}
          onFit={() => handle?.fit()}
        />
        {#if model.attribution.length > 0}
          <MapAttribution entries={model.attribution} placement="overlay" />
        {/if}
      </MapView>
      </div>
    {/snippet}
    {#snippet panel()}
      <div class="panel" data-panel={step}>
        {#if model.problem !== undefined}
          <Banner tone="danger" title={model.problem} dismissible onDismiss={act.dismissProblem} />
        {/if}
        {#if step === "basics"}
          <MapBasics
            title={model.title}
            description={model.description}
            region={model.region}
            timeZone={model.timeZone}
            zones={model.zones}
            missing={model.missing}
            {readOnly}
            onTitle={act.setTitle}
            onDescription={act.setDescription}
            onRegion={act.setRegion}
            onTimeZone={act.setTimeZone}
          />
          <div class="next">
            <Button
              variant="secondary"
              icon="ui.chevronRight"
              iconPosition="end"
              label={{ key: "maps.editor.basics.next" }}
              onPress={() => go("border")}
            />
          </div>
        {:else if step === "border"}
          <p class="rule">
            <Icon name="ui.info" size="sm" />
            <Text msg={{ key: "maps.editor.border.rule" }} role="footnote" tone="inherit" />
          </p>
          <BorderEditor
            parts={model.parts}
            {selectedPart}
            {selectedVertex}
            drawing={drawingOn ? { mode: drawMode, corners: drawing.length, areaM2: drawingArea } : undefined}
            onDraw={(mode) => {
              drawMode = mode;
              drawingOn = true;
              drawing = [];
              selectedVertex = undefined;
            }}
            onUndoCorner={() => (drawing = drawing.slice(0, -1))}
            onCancelDrawing={stopDrawing}
            onFinishDrawing={() => finish()}
            onSelectPart={(id) => {
              selectedPart = id;
              selectedVertex = undefined;
              flyTo(model.parts.find((p) => p.id === id)?.ring);
            }}
            onSetMode={(id, mode) => act.setBorder(model.parts.map((p) => (p.id === id ? { ...p, mode } : p)))}
            onDeletePart={(id) => {
              act.setBorder(model.parts.filter((p) => p.id !== id));
              if (selectedPart === id) selectedPart = undefined;
            }}
            onSelectVertex={(i) => (selectedVertex = i)}
            onInsertVertex={(id, after) => changeRing(id, (r) => insertVertex(r, after))}
            onRemoveVertex={(id, i) => changeRing(id, (r) => removeVertex(r, i))}
            query={model.placeQuery}
            searchState={model.placeSearch}
            results={model.places}
            {previewed}
            onSearch={(q) => {
              previewed = undefined;
              act.searchPlaces(q);
            }}
            onPreview={(id) => (previewed = id)}
            onImport={(id, mode) => {
              previewed = undefined;
              selectedPart = undefined;
              act.addPlace(id, mode);
            }}
          />
          {#if !model.hasMap}
            {@render buildNext()}
          {/if}
        {:else if step === "exclusions"}
          <ExclusionEditor
            zones={model.exclusions}
            selected={selectedZone}
            drawing={drawingOn ? { corners: drawing.length } : undefined}
            onDraw={() => {
              drawingOn = true;
              drawing = [];
              selectedVertex = undefined;
            }}
            onUndoCorner={() => (drawing = drawing.slice(0, -1))}
            onCancelDrawing={stopDrawing}
            onFinishDrawing={() => finish()}
            onSelect={(id) => {
              selectedZone = id;
              selectedVertex = undefined;
              flyTo(model.exclusions.find((z) => z.id === id)?.ring);
            }}
            onLabel={(id, label) =>
              act.setExclusions(model.exclusions.map((z: ExclusionView) => (z.id === id ? { ...z, label } : z)))}
            onDelete={(id) => {
              act.setExclusions(model.exclusions.filter((z) => z.id !== id));
              if (selectedZone === id) selectedZone = undefined;
            }}
          />
        {:else if needsBuild}
          {@render buildFirst()}
        {:else if step === "transit"}
          <TransitPicker
            systems={model.systems}
            modes={model.modes}
            state={model.mapLoading ? "loading" : "ready"}
            stationCount={model.stationCount}
            {highlighted}
            onMode={act.setMode}
            onSystem={act.setSystem}
            onHighlight={(id) => (highlighted = id)}
          />
        {:else if step === "stations"}
          <StationEditor
            stations={model.stations}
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
            onRename={act.rename}
            onInclude={act.include}
            onPick={(id, on) => {
              const next = new Set(picked);
              if (on) next.add(id);
              else next.delete(id);
              picked = next;
            }}
            onMerge={(into, ids) => {
              act.merge(into, ids);
              picked = new Set();
            }}
            onStartPlacing={() => {
              placing = true;
              placed = undefined;
              selectedStation = undefined;
            }}
            onCancelPlacing={() => {
              placing = false;
              placed = undefined;
            }}
            onAdd={({ name, modes }) => {
              if (placed === undefined) return;
              act.addStation(placed, name, modes);
              placing = false;
              placed = undefined;
            }}
            onFilter={(f) => (filter = f)}
            onQuery={(q) => (stationQuery = q)}
          />
        {:else}
          <DraftStatus
            build={model.build}
            buildBlocker={model.buildBlocker}
            entries={model.entries}
            {acknowledged}
            {shown}
            {changelog}
            publishState={model.publishState}
            publishedVersion={model.publishedVersion}
            onBuild={act.build}
            onShow={show}
            onFix={() => go("stations")}
            onAcknowledge={(i, on) => {
              const next = new Set(acknowledged);
              if (on) next.add(i);
              else next.delete(i);
              acknowledged = next;
            }}
            onChangelog={(text) => (changelog = text.slice(0, MAX_CHANGELOG_CHARS))}
            onPublish={() => act.publish(changelog, acknowledged)}
            {subjectOf}
          />
        {/if}
      </div>
    {/snippet}
  </MapEditorShell>
</div>

<style>
  .editor {
    box-sizing: border-box;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    overflow: hidden;
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-400);
  }

  .canvas {
    position: relative;
    inline-size: 100%;
    block-size: 100%;
  }

  /* The phone's drawing bar, over the top of the map while the sheet is down. */
  .draw-bar {
    position: absolute;
    inset-block-start: var(--wp-space-200);
    inset-inline: var(--wp-space-200) calc(var(--wp-space-200) + 3.5rem);
    z-index: 3;
    display: flex;
    align-items: center;
    gap: var(--wp-space-100);
    padding: var(--wp-space-100) var(--wp-space-100) var(--wp-space-100) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-primary);
    box-shadow: var(--wp-elevation-2-shadow);
  }

  .draw-count {
    flex: 1 1 auto;
    min-inline-size: 0;
  }

  .not-built {
    position: absolute;
    inset-block-start: var(--wp-space-300);
    inset-inline-start: var(--wp-space-300);
    z-index: 2;
    max-inline-size: calc(100% - 6rem);
    margin: 0;
    padding: var(--wp-space-100) var(--wp-space-300);
    border-radius: var(--wp-radius-md);
    background: var(--wp-sys-surface-raised);
    color: var(--wp-sys-text-secondary);
    box-shadow: var(--wp-elevation-1-shadow);
    pointer-events: none;
  }

  .rule {
    display: flex;
    align-items: flex-start;
    gap: var(--wp-space-100);
    margin: 0;
    color: var(--wp-sys-text-secondary);
  }

  .reason {
    max-inline-size: 16rem;
    text-align: end;
  }

  .next {
    display: flex;
    justify-content: flex-end;
  }

  .build-first {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--wp-space-300);
  }
</style>
