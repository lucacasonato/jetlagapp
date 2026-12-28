<!--
  The seekers' annotations on the map (04 §5.7 `AnnotationLayer`, 02 §4.6),
  and the gestures that draw them. It goes inside a `MapView` (as a child)
  and draws on its surface: pins, freehand lines, areas (note, eliminate,
  focus), labels and station marks, with the selected one glowing and a
  hovered one glowing faintly. Annotations not yet synced are faded.

  With no tool, a tap on an annotation selects it (`onSelect`) and a tap
  elsewhere clears the selection. With a tool:
  - pin, label: a tap reports the place (`onPlace`);
  - station: a tap on a station reports it;
  - line: a one-finger drag draws; the stroke is simplified (Douglas-Peucker
    at 1.5 px, harder if it has more than 2,000 points) and reported. Two
    fingers still move the map;
  - area: taps add corners to the `draft`; a tap on the first corner, once
    there are three, closes it and reports it;
  - measure: taps add points to the `draft`; the total is drawn on the last
    point. Nothing is reported or stored.
  The draft is bindable, so the toolbar's undo and done act on it.

  Keyboard: with a tool and the map focused, a cross marks the middle of the
  map and Enter (or Space) taps there. The layer itself draws nothing in the
  page; `AnnotationList` is the text alternative.

  The data is seekers' only; a hider's screen never has any to pass (D6).
-->
<script lang="ts">
  import { untrack } from "svelte";
  import {
    annotationData,
    type AnnotationDraft,
    type AnnotationInput,
    ANNOTATION_POINT_LIMITS,
    draftData,
    freehandLine,
    type Position,
    type ScreenPoint,
    type SurfacePointer,
  } from "@jetlag/map";
  import { getMessagesContext } from "../context/messages.ts";
  import { getMapViewContext } from "./map-context.ts";
  import {
    AREA_MIN_POINTS,
    type AnnotationPlacement,
    type AnnotationTool,
    measuredM,
  } from "./annotation.ts";

  interface Props {
    annotations: readonly AnnotationInput[];
    selected?: string | undefined;
    /** The annotation under the mouse. */
    hovered?: string | undefined;
    tool?: AnnotationTool | undefined;
    /** The drawing in progress (area corners, measure points, a stroke). */
    draft?: AnnotationDraft | undefined;
    onSelect?: ((id: string | undefined) => void) | undefined;
    onPlace?: ((placement: AnnotationPlacement) => void) | undefined;
  }

  let {
    annotations,
    selected,
    hovered = $bindable(),
    tool,
    draft = $bindable(),
    onSelect,
    onPlace,
  }: Props = $props();

  const view = getMapViewContext();
  const messages = getMessagesContext();
  if (view === undefined) {
    throw new Error("AnnotationLayer goes inside a MapView.");
  }

  /** A tap this close to the first corner closes the area. */
  const CLOSE_PX = 22;
  /** Stroke points closer than this to the last one are skipped. */
  const STEP_PX = 2;

  const stations = $derived(
    new Map(view.scene.stations.features.map((f) => [f.properties.id, f.geometry.coordinates])),
  );

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    const at = stations;
    surface.setAnnotations(annotationData(annotations, {
      selected,
      hovered: tool === undefined ? hovered : undefined,
      stationAt: (id) => at.get(id),
    }));
  });

  // Taken off the map with the layer.
  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    return () => {
      surface.setAnnotations(annotationData([], { stationAt: () => undefined }));
      surface.setDraft(draftData(undefined));
    };
  });

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    const metres = measuredM(draft);
    const total = metres === undefined
      ? undefined
      : messages.resolve({ key: "maps.annotation.measured", params: { distance: { metres } } });
    surface.setDraft(draftData(draft, total));
  });

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    surface.setDrawing(tool === undefined ? "none" : tool === "line" ? "freehand" : "taps");
    return () => surface.setDrawing("none");
  });

  // A tool change drops a draft of another tool.
  $effect(() => {
    const current = tool;
    untrack(() => {
      if (draft !== undefined && draft.tool !== current) draft = undefined;
    });
  });

  function addPoint(kind: "area" | "measure", at: Position): void {
    const points = draft?.tool === kind ? draft.points : [];
    if (kind === "area" && points.length >= ANNOTATION_POINT_LIMITS.ringPoints) return;
    draft = { tool: kind, points: [...points, at] };
  }

  function tap(pointer: SurfacePointer): boolean {
    const surface = view?.surface;
    if (surface === undefined) return false;
    switch (tool) {
      case undefined: {
        const hit = surface.hitAt(pointer.point, ["annotation"]);
        if (hit.kind === "annotation") {
          onSelect?.(hit.id);
          return true;
        }
        if (selected !== undefined) onSelect?.(undefined);
        return false;
      }
      case "pin":
      case "label":
        onPlace?.({ kind: tool, point: pointer.at });
        return true;
      case "station": {
        const hit = surface.hitAt(pointer.point, ["station"]);
        if (hit.kind === "station") onPlace?.({ kind: "station", stationId: hit.id });
        return true;
      }
      case "area": {
        const points = draft?.tool === "area" ? draft.points : [];
        const first = points[0];
        if (first !== undefined && points.length >= AREA_MIN_POINTS) {
          const p = surface.project(first);
          if (Math.hypot(p.x - pointer.point.x, p.y - pointer.point.y) <= CLOSE_PX) {
            onPlace?.({ kind: "area", ring: points });
            draft = undefined;
            return true;
          }
        }
        addPoint("area", pointer.at);
        return true;
      }
      case "measure":
        addPoint("measure", pointer.at);
        return true;
      case "line":
        return true;
    }
  }

  let stroke: { point: ScreenPoint; at: Position }[] = [];

  $effect(() => {
    const surface = view.surface;
    if (surface === undefined) return;
    return surface.listen({
      tap,
      hover: (id) => {
        hovered = id;
      },
      strokeStart: (pointer) => {
        if (tool !== "line") return;
        stroke = [pointer];
        draft = { tool: "line", points: [pointer.at] };
      },
      strokeMove: (pointer) => {
        if (tool !== "line" || stroke.length === 0) return;
        const last = stroke[stroke.length - 1]!;
        if (Math.hypot(pointer.point.x - last.point.x, pointer.point.y - last.point.y) < STEP_PX) return;
        stroke.push(pointer);
        draft = { tool: "line", points: stroke.map((s) => s.at) };
      },
      strokeEnd: () => {
        if (tool !== "line") return;
        const points = freehandLine(stroke);
        stroke = [];
        draft = undefined;
        if (points !== undefined) onPlace?.({ kind: "line", points });
      },
      strokeCancel: () => {
        stroke = [];
        if (draft?.tool === "line") draft = undefined;
      },
    });
  });

  // Keyboard: Enter or Space on the focused map taps at the cross.
  let anchor = $state<HTMLElement>();
  let mapFocused = $state(false);
  const crosshair = $derived(mapFocused && tool !== undefined && tool !== "line");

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
    const onKey = (event: KeyboardEvent) => {
      if (!isCanvas(event.target) || tool === undefined || tool === "line") return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const surface = view?.surface;
      if (surface === undefined) return;
      event.preventDefault();
      const canvas = event.target as HTMLElement;
      const point = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
      tap({ point, at: surface.unproject(point) });
    };
    root.addEventListener("focusin", onFocus);
    root.addEventListener("focusout", onBlur);
    root.addEventListener("keydown", onKey);
    return () => {
      root.removeEventListener("focusin", onFocus);
      root.removeEventListener("focusout", onBlur);
      root.removeEventListener("keydown", onKey);
    };
  });
</script>

<span class="anchor" bind:this={anchor} aria-hidden="true"></span>
{#if crosshair}
  <div class="crosshair" aria-hidden="true" data-annotation-crosshair></div>
{/if}

<style>
  .anchor {
    display: none;
  }

  /* The point Enter places: the middle of the map, in the focus colour. */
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
