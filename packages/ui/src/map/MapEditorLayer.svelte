<!--
  The map editor's drawing on the map (04 §5.7 `BorderEditor` tools and
  `StationCurator`'s map, 02 §1.3–1.6). It goes inside a `MapView` (as a
  child) and draws on its surface: the border as it will be (a faint fill and
  the game border's edge), its parts (a part that is cut out is hatched with a
  dashed red edge), the selected part glowing amber with its corners and the
  middles of its edges, the part being drawn, a boundary previewed before it
  is imported (dashed blue), and the draft's stations (excluded ones hollow,
  rings for a highlighted line, an issue, or a station picked for a merge).

  Presses, by `tool`:
  - `select`: a corner selects it and can be dragged (the map does not pan);
    the middle of an edge inserts a corner there; a station selects it; inside
    a part selects the part (the smallest one under the press); elsewhere
    clears the selection.
  - `draw`: a press adds a corner to `drawing`; a press on the first corner,
    once there are three, finishes the part (`onDrawn`).
  - `place`: a press reports where (`onPlace`), for a station added by hand.

  On touch looks the handles are finger-sized (24 pt corners, 16 pt
  midpoints, a 44 pt hit area), and a dragged corner rides above the finger
  so the point stays in sight.

  Keyboard, with the map focused: with `draw` or `place` a cross marks the
  middle of the map and Enter or Space presses there. With a corner selected,
  the arrow keys move it (Shift: further), Delete removes it, `[` and `]` go to
  the previous and next corner, `I` inserts a corner after it and Escape lets
  it go. What changed is announced. The panels list the same corners and
  stations, so nothing needs the canvas.

  It draws nothing in the page but the cross and the announcement; the screen
  holds the draft and every change goes through the callbacks.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import {
    containsPoint,
    editorData,
    type EditorStation,
    EMPTY_EDITOR,
    MIN_RING_POINTS,
    type MultiPoly,
    moveVertex,
    type Position,
    type ScreenPoint,
    type SurfacePointer,
  } from "@jetlag/map";
  import VisuallyHidden from "../a11y/VisuallyHidden.svelte";
  import LiveRegion from "../a11y/LiveRegion.svelte";
  import Text from "../foundations/Text.svelte";
  import type { MsgRef } from "../msg.ts";
  import { useLook } from "../context/look.ts";
  import { getMapViewContext } from "./map-context.ts";
  import type { BorderPartMode, BorderPartView } from "./map-editor.ts";

  interface Props {
    parts?: readonly BorderPartView[];
    selectedPart?: string | undefined;
    selectedVertex?: number | undefined;
    /** Show and use the corners of the selected part. */
    editBorder?: boolean;
    /** What a press does. `undefined`: nothing but pan and zoom. */
    tool?: "select" | "draw" | "place" | undefined;
    /** Whether the part being drawn adds or cuts out. */
    drawMode?: BorderPartMode;
    /** Corners of the part being drawn. */
    drawing?: readonly Position[];
    /** A boundary shown before it is imported. */
    preview?: MultiPoly | undefined;
    stations?: readonly EditorStation[];
    selectedStation?: string | undefined;
    /** Stations picked for a merge. */
    picked?: ReadonlySet<string> | undefined;
    onSelectPart?: ((id: string | undefined) => void) | undefined;
    onSelectVertex?: ((index: number | undefined) => void) | undefined;
    onMoveVertex?: ((partId: string, index: number, at: Position) => void) | undefined;
    onInsertVertex?: ((partId: string, after: number, at: Position) => void) | undefined;
    onRemoveVertex?: ((partId: string, index: number) => void) | undefined;
    /** A part was drawn: its corners, in order. */
    onDrawn?: ((ring: readonly Position[]) => void) | undefined;
    onSelectStation?: ((id: string | undefined) => void) | undefined;
    onPlace?: ((at: Position) => void) | undefined;
  }

  let {
    parts = [],
    selectedPart,
    selectedVertex,
    editBorder = false,
    tool,
    drawMode = "add",
    drawing = $bindable([]),
    preview,
    stations = [],
    selectedStation,
    picked,
    onSelectPart,
    onSelectVertex,
    onMoveVertex,
    onInsertVertex,
    onRemoveVertex,
    onDrawn,
    onSelectStation,
    onPlace,
  }: Props = $props();

  const view = getMapViewContext();
  if (view === undefined) {
    throw new Error("MapEditorLayer goes inside a MapView.");
  }

  const look = useLook();
  /** Finger-sized handles on the phone looks. */
  const touch = $derived(look.value !== "web");
  /** Half the hit area of a handle: 44 pt for a finger, 28 for a mouse. */
  const hitRadius = $derived(touch ? 22 : 14);
  /** A finger drags a corner this far above itself, so the point is not under it. */
  const FINGER_LIFT_PX = 48;

  /** A press this close to the first corner finishes the part. */
  const CLOSE_PX = 22;
  /** How far an arrow key moves a corner, in pixels on the screen. */
  const NUDGE_PX = 4;
  const NUDGE_FAR_PX = 24;

  /** A corner being dragged, drawn where the pointer is until it is dropped. */
  let dragged = $state<{ partId: string; index: number; at: Position; moved: boolean; lift: number }>();
  let announcement = $state<MsgRef>();

  const shown = $derived(
    dragged === undefined
      ? parts
      : parts.map((p) => (p.id === dragged!.partId ? { ...p, ring: moveVertex(p.ring, dragged!.index, dragged!.at) } : p)),
  );
  const part = $derived(parts.find((p) => p.id === selectedPart));

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    surface.setEditor(editorData({
      parts: shown,
      selectedPart,
      selectedVertex,
      handles: editBorder && tool === "select",
      partEdges: editBorder,
      touch,
      drawing: drawing.length > 0 ? { mode: drawMode, points: drawing } : undefined,
      preview,
      stations,
      selectedStation,
      pickedStations: picked,
    }));
  });

  // Taken off the map with the layer.
  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    return () => surface.setEditor(EMPTY_EDITOR);
  });

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    surface.setDrawing(tool === "draw" || tool === "place" ? "taps" : "none");
    return () => surface.setDrawing("none");
  });

  // Another tool drops a drawing in progress.
  $effect(() => {
    if (tool !== "draw") {
      untrack(() => {
        if (drawing.length > 0) drawing = [];
      });
    }
  });

  function corner(index: number, of: number): MsgRef {
    return { key: "maps.editor.border.cornerOf", params: { index: index + 1, count: of } };
  }

  function selectVertex(index: number | undefined): void {
    onSelectVertex?.(index);
    if (index !== undefined && part !== undefined) announcement = corner(index, part.ring.length);
  }

  /** The smallest part under a point: a cut-out inside an added part wins. */
  function partAt(at: Position): string | undefined {
    let best: { id: string; size: number } | undefined;
    for (const p of parts) {
      if (p.ring.length < MIN_RING_POINTS) continue;
      const ring = [...p.ring, p.ring[0]!].map((q): [number, number] => [q[0], q[1]]);
      if (!containsPoint([[ring]], at)) continue;
      const xs = p.ring.map((q) => q[0]);
      const ys = p.ring.map((q) => q[1]);
      const size = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
      if (best === undefined || size < best.size) best = { id: p.id, size };
    }
    return best?.id;
  }

  function addCorner(pointer: SurfacePointer): void {
    const surface = view?.surface;
    const first = drawing[0];
    if (surface !== undefined && first !== undefined && drawing.length >= MIN_RING_POINTS) {
      const p = surface.project(first);
      if (Math.hypot(p.x - pointer.point.x, p.y - pointer.point.y) <= CLOSE_PX) {
        const ring = drawing;
        drawing = [];
        onDrawn?.(ring);
        announcement = { key: "maps.editor.border.drawn" };
        return;
      }
    }
    drawing = [...drawing, pointer.at];
    announcement = { key: "maps.editor.border.cornerAdded", params: { count: drawing.length } };
  }

  function tap(pointer: SurfacePointer): boolean {
    const surface = view?.surface;
    if (surface === undefined || tool === undefined) return false;
    switch (tool) {
      case "draw":
        addCorner(pointer);
        return true;
      case "place":
        onPlace?.(pointer.at);
        return true;
      case "select": {
        const hit = surface.hitAt(
          pointer.point,
          editBorder ? ["vertex", "midpoint", "editStation"] : ["editStation"],
          hitRadius,
        );
        if (hit.kind === "vertex") {
          selectVertex(hit.index);
          return true;
        }
        if (hit.kind === "midpoint" && part !== undefined) {
          const ring = part.ring;
          const a = ring[hit.index]!;
          const b = ring[(hit.index + 1) % ring.length]!;
          onInsertVertex?.(part.id, hit.index, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
          selectVertex(hit.index + 1);
          return true;
        }
        if (hit.kind === "editStation") {
          onSelectStation?.(hit.id);
          return true;
        }
        if (editBorder) {
          const id = partAt(pointer.at);
          onSelectPart?.(id);
          if (id !== selectedPart) onSelectVertex?.(undefined);
          return id !== undefined;
        }
        if (selectedStation !== undefined) onSelectStation?.(undefined);
        return false;
      }
    }
  }

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    return surface.listen({
      tap,
      cursor: (point: ScreenPoint) => {
        if (tool === "draw" || tool === "place") return "crosshair";
        if (tool !== "select") return undefined;
        if (dragged !== undefined) return "grabbing";
        const hit = surface.hitAt(point, editBorder ? ["vertex", "midpoint", "editStation"] : ["editStation"]);
        if (hit.kind === "vertex") return "grab";
        if (hit.kind === "midpoint") return "copy";
        if (hit.kind === "editStation") return "pointer";
        return undefined;
      },
      dragStart: (pointer) => {
        if (tool !== "select" || !editBorder || part === undefined) return false;
        const hit = surface.hitAt(pointer.point, ["vertex"], hitRadius);
        if (hit.kind !== "vertex" || hit.id !== part.id) return false;
        dragged = {
          partId: part.id,
          index: hit.index,
          at: part.ring[hit.index]!,
          moved: false,
          lift: pointer.touch === true ? FINGER_LIFT_PX : 0,
        };
        selectVertex(hit.index);
        return true;
      },
      dragMove: (pointer) => {
        if (dragged === undefined) return;
        const at = dragged.lift === 0
          ? pointer.at
          : surface.unproject({ x: pointer.point.x, y: pointer.point.y - dragged.lift });
        dragged = { ...dragged, at, moved: true };
      },
      dragEnd: (cancelled) => {
        const done = dragged;
        dragged = undefined;
        if (done === undefined || cancelled || !done.moved) return;
        onMoveVertex?.(done.partId, done.index, done.at);
        announcement = { key: "maps.editor.border.cornerMoved", params: { index: done.index + 1 } };
      },
    });
  });

  // Keyboard on the focused map.
  let anchor = $state<HTMLElement>();
  let mapFocused = $state(false);
  const crosshair = $derived(mapFocused && (tool === "draw" || tool === "place"));

  function nudge(dx: number, dy: number): void {
    const surface = view?.surface;
    if (surface === undefined || part === undefined || selectedVertex === undefined) return;
    const at = part.ring[selectedVertex];
    if (at === undefined) return;
    const p = surface.project(at);
    onMoveVertex?.(part.id, selectedVertex, surface.unproject({ x: p.x + dx, y: p.y + dy }));
    announcement = { key: "maps.editor.border.cornerMoved", params: { index: selectedVertex + 1 } };
  }

  function onCornerKey(event: KeyboardEvent): boolean {
    if (tool !== "select" || !editBorder || part === undefined) return false;
    const count = part.ring.length;
    const far = event.shiftKey ? NUDGE_FAR_PX : NUDGE_PX;
    if (selectedVertex === undefined) {
      if (event.key === "]" || event.key === "[") {
        selectVertex(event.key === "]" ? 0 : count - 1);
        return true;
      }
      return false;
    }
    switch (event.key) {
      case "ArrowLeft":
        nudge(-far, 0);
        return true;
      case "ArrowRight":
        nudge(far, 0);
        return true;
      case "ArrowUp":
        nudge(0, -far);
        return true;
      case "ArrowDown":
        nudge(0, far);
        return true;
      case "]":
        selectVertex((selectedVertex + 1) % count);
        return true;
      case "[":
        selectVertex((selectedVertex - 1 + count) % count);
        return true;
      case "Delete":
      case "Backspace":
        if (count <= MIN_RING_POINTS) {
          announcement = { key: "maps.editor.border.cornerMinimum" };
          return true;
        }
        onRemoveVertex?.(part.id, selectedVertex);
        announcement = { key: "maps.editor.border.cornerRemoved", params: { index: selectedVertex + 1 } };
        onSelectVertex?.(Math.min(selectedVertex, count - 2));
        return true;
      case "i":
      case "I": {
        const a = part.ring[selectedVertex]!;
        const b = part.ring[(selectedVertex + 1) % count]!;
        onInsertVertex?.(part.id, selectedVertex, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        onSelectVertex?.(selectedVertex + 1);
        announcement = corner(selectedVertex + 1, count + 1);
        return true;
      }
      case "Escape":
        onSelectVertex?.(undefined);
        return true;
    }
    return false;
  }

  $effect(() => {
    const root = anchor?.closest<HTMLElement>("[data-map-state]");
    if (root === undefined || root === null) return;
    const isCanvas = (target: EventTarget | null): boolean =>
      target instanceof HTMLElement && target.classList.contains("maplibregl-canvas");
    const onFocus = (event: FocusEvent) => {
      mapFocused = isCanvas(event.target);
    };
    const onBlur = (event: FocusEvent) => {
      if (isCanvas(event.target)) mapFocused = false;
    };
    // Capture: the map's own arrow keys pan, and a moved corner must not.
    const onKey = (event: KeyboardEvent) => {
      if (!isCanvas(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((tool === "draw" || tool === "place") && (event.key === "Enter" || event.key === " ")) {
        const surface = view?.surface;
        if (surface === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        const canvas = event.target as HTMLElement;
        const point = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
        tap({ point, at: surface.unproject(point) });
        return;
      }
      if (onCornerKey(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    root.addEventListener("focusin", onFocus);
    root.addEventListener("focusout", onBlur);
    root.addEventListener("keydown", onKey, { capture: true });
    return () => {
      root.removeEventListener("focusin", onFocus);
      root.removeEventListener("focusout", onBlur);
      root.removeEventListener("keydown", onKey, { capture: true });
    };
  });
</script>

<span class="anchor" bind:this={anchor} aria-hidden="true"></span>
{#if crosshair}
  <div class="crosshair" aria-hidden="true" data-editor-crosshair></div>
{/if}
<VisuallyHidden>
  <LiveRegion>
    {#if announcement !== undefined}
      <Text msg={announcement} />
    {/if}
  </LiveRegion>
</VisuallyHidden>

<style>
  .anchor {
    display: none;
  }

  /* The point Enter presses: the middle of the map, in the focus colour. */
  .crosshair {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 50%;
    z-index: 1;
    inline-size: 2.5rem;
    block-size: 2.5rem;
    translate: -50% -50%;
    pointer-events: none;
    background:
      linear-gradient(var(--wp-sys-focus-ring), var(--wp-sys-focus-ring)) center / 2px 100% no-repeat,
      linear-gradient(var(--wp-sys-focus-ring), var(--wp-sys-focus-ring)) center / 100% 2px no-repeat;
    filter: drop-shadow(0 0 1px var(--wp-sys-surface-raised)) drop-shadow(0 0 1px var(--wp-sys-surface-raised));
  }

  :global([dir="rtl"]) .crosshair {
    translate: 50% -50%;
  }
</style>
