<!--
  Story harness for the annotation components (DS-24): a seeker's map with
  the annotation layer, the toolbar, the editor sheet and the list, wired the
  way a screen wires them. It holds what the screen and its store would: the
  annotations, the selection, the tool, the draft, and an undo history. New
  annotations get ids as the client makes them. It is not part of the design
  system.
-->
<script lang="ts">
  import {
    type CameraState,
    type CameraTarget,
    defaultVisible,
    layerGroups,
    type MapLayerId,
  } from "@jetlag/map";
  import Disclosure from "../containers/Disclosure.svelte";
  import { getThemeContext } from "../context/theme.ts";
  import type { MapHandle } from "./map.ts";
  import MapAttribution from "./MapAttribution.svelte";
  import MapControls from "./MapControls.svelte";
  import MapView from "./MapView.svelte";
  import AnnotationEditor from "./AnnotationEditor.svelte";
  import AnnotationLayer from "./AnnotationLayer.svelte";
  import AnnotationList from "./AnnotationList.svelte";
  import AnnotationToolbar from "./AnnotationToolbar.svelte";
  import {
    type AnnotationDraft,
    type AnnotationInput,
    type AnnotationPlacement,
    type AnnotationShape,
    type AnnotationTool,
    annotationCamera,
    closeDraft,
    describeAnnotation,
    measuredM,
    undoDraft,
  } from "./annotation.ts";
  import { type StoryMap, storyAnnotationCamera, storyAnnotationId, storyAnnotations } from "../storydata-map.ts";

  interface Props {
    map: StoryMap;
    /** Start with the story's annotations, or none. */
    empty?: boolean;
    selected?: string | undefined;
    hovered?: string | undefined;
    tool?: AnnotationTool | undefined;
    draft?: AnnotationDraft | undefined;
    /** Open the editor on this annotation (by index) at the start. */
    editIndex?: number | undefined;
    camera?: CameraTarget | undefined;
    listOpen?: boolean;
    /** Show the toolbar. Off for a picture of the drawing only. */
    toolbar?: boolean;
  }

  const {
    map,
    empty = false,
    selected: selectedAtStart,
    hovered: hoveredAtStart,
    tool: toolAtStart,
    draft: draftAtStart,
    editIndex,
    camera,
    listOpen = false,
    toolbar = true,
  }: Props = $props();

  const theme = getThemeContext();

  // svelte-ignore state_referenced_locally
  let annotations = $state<AnnotationInput[]>(empty ? [] : storyAnnotations(map));
  // svelte-ignore state_referenced_locally
  let selected = $state<string | undefined>(selectedAtStart);
  // svelte-ignore state_referenced_locally
  let hovered = $state<string | undefined>(hoveredAtStart);
  // svelte-ignore state_referenced_locally
  let tool = $state<AnnotationTool | undefined>(toolAtStart);
  // svelte-ignore state_referenced_locally
  let draft = $state<AnnotationDraft | undefined>(draftAtStart);
  let history = $state<AnnotationInput[][]>([]);
  let made = 0;

  /** What the editor works on: a new shape (no id) or an existing annotation. */
  let editing = $state<{ shape: AnnotationShape; id?: string | undefined } | undefined>();
  let editorOpen = $state(false);

  // svelte-ignore state_referenced_locally
  if (editIndex !== undefined) {
    const a = annotations[editIndex];
    if (a !== undefined) {
      editing = { shape: a.shape, id: a.id };
      editorOpen = true;
    }
  }

  const groups = $derived(layerGroups(map.scene, { players: [], zones: [], annotations: true }));
  const visible = $derived<ReadonlySet<MapLayerId>>(defaultVisible(groups));
  const names = $derived(new Map(map.scene.stations.features.map((f) => [f.properties.id, f.properties.name])));
  const stationName = (id: string): string | undefined => names.get(id);
  const stations = $derived(new Map(map.scene.stations.features.map((f) => [f.properties.id, f.geometry.coordinates])));
  const stationAt = (id: string) => stations.get(id);

  let handle = $state<MapHandle>();
  let live = $state<CameraState>();

  function commit(next: AnnotationInput[]): void {
    history = [...history, annotations];
    annotations = next;
  }

  function open(shape: AnnotationShape, id?: string): void {
    editing = { shape, id };
    editorOpen = true;
  }

  function place(p: AnnotationPlacement): void {
    switch (p.kind) {
      case "pin":
        open({ kind: "pin", point: p.point, note: null });
        break;
      case "label":
        open({ kind: "label", point: p.point, text: "" });
        break;
      case "station":
        open({ kind: "station", stationId: p.stationId, mark: "cleared", note: null });
        break;
      case "area":
        open({ kind: "area", purpose: "note", ring: p.ring, note: null });
        break;
      case "line":
        commit([...annotations, { id: storyAnnotationId(made++), shape: { kind: "line", points: p.points, note: null } }]);
        break;
    }
  }

  function save(shape: AnnotationShape): void {
    const id = editing?.id;
    if (id === undefined) {
      commit([...annotations, { id: storyAnnotationId(made++), shape }]);
    } else {
      commit(annotations.map((a) => (a.id === id ? { ...a, shape } : a)));
    }
  }

  function remove(id: string): void {
    commit(annotations.filter((a) => a.id !== id));
    if (selected === id) selected = undefined;
  }

  function undo(): void {
    if (draft !== undefined) {
      draft = undoDraft(draft);
      return;
    }
    const previous = history.at(-1);
    if (previous === undefined) return;
    history = history.slice(0, -1);
    annotations = previous;
    if (selected !== undefined && !annotations.some((a) => a.id === selected)) selected = undefined;
  }

  function done(): void {
    const area = closeDraft(draft);
    draft = undefined;
    tool = undefined;
    if (area !== undefined) place(area);
  }

  const current = $derived(annotations.find((a) => a.id === selected));
  const canUndo = $derived(draft !== undefined || history.length > 0);
</script>

<div
  class="demo"
  data-look={theme.look}
  data-annotation-count={annotations.length}
  data-selected={selected}
  data-hovered={hovered}
  data-tool={tool}
  data-draft-points={draft?.points.length ?? 0}
>
  <div class="frame">
    <MapView
      scene={map.scene}
      basemap={map.basemap}
      {visible}
      camera={camera ?? storyAnnotationCamera(map)}
      bind:handle
      onCamera={(c) => (live = c)}
    >
      <AnnotationLayer
        {annotations}
        {selected}
        bind:hovered
        {tool}
        bind:draft
        onSelect={(id) => (selected = id)}
        onPlace={place}
      />
      <MapControls
        controls={theme.look === "web" ? ["zoom", "compass", "fit"] : ["compass", "fit"]}
        bearing={live?.bearing ?? 0}
        onZoomIn={() => handle?.zoomIn()}
        onZoomOut={() => handle?.zoomOut()}
        onCompass={() => handle?.resetNorth()}
        onFit={() => handle?.fit()}
      />
      {#if toolbar}
        <AnnotationToolbar
          {tool}
          {canUndo}
          measured={measuredM(draft)}
          selection={current === undefined ? undefined : describeAnnotation(current, stationName)}
          onTool={(t) => {
            tool = t;
            if (t !== undefined) selected = undefined;
          }}
          onUndo={undo}
          onDone={done}
          onEdit={() => {
            if (current !== undefined) open(current.shape, current.id);
          }}
          onDelete={() => {
            if (current !== undefined) remove(current.id);
          }}
          onDeselect={() => (selected = undefined)}
        />
      {/if}
      <MapAttribution entries={map.attribution} placement="overlay" />
    </MapView>
  </div>

  <Disclosure title={{ key: "maps.annotation.list.title" }} level={3} expanded={listOpen}>
    <AnnotationList
      {annotations}
      {selected}
      {stationName}
      onSelect={(id) => {
        selected = id;
        const a = annotations.find((x) => x.id === id);
        const target = a === undefined ? undefined : annotationCamera(a, stationAt);
        if (target !== undefined) handle?.moveTo(target);
      }}
      onEdit={(id) => {
        const a = annotations.find((x) => x.id === id);
        if (a !== undefined) open(a.shape, a.id);
      }}
      onDelete={remove}
    />
  </Disclosure>
</div>

{#if editing !== undefined}
  <AnnotationEditor
    bind:open={editorOpen}
    shape={editing.shape}
    existing={editing.id !== undefined}
    stationName={editing.shape.kind === "station" ? stationName(editing.shape.stationId) : undefined}
    onSave={save}
    onDelete={() => {
      if (editing?.id !== undefined) remove(editing.id);
    }}
  />
{/if}

<style>
  .demo {
    display: flex;
    flex-direction: column;
    gap: var(--wp-space-300);
    box-sizing: border-box;
    inline-size: 100%;
  }

  .frame {
    position: relative;
    min-block-size: 34rem;
    border-radius: var(--wp-radius-md);
    overflow: hidden;
  }

  .frame > :global(.view) {
    position: absolute;
    inset: 0;
  }
</style>
