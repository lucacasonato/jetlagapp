// MapSurface: the one map renderer (V2-1, 02 §7.1). MapLibre GL JS in the page,
// the basemap from a PMTiles archive through the `pmtiles` protocol, the
// game's layers as GL layers over a few GeoJSON sources. Screens and design
// system components talk to this and never to MapLibre.
//
// MapLibre is loaded when the first surface is made, so a screen without a
// map does not pay for it.

import type { GeoJSONSource, Map as GlMap } from "maplibre-gl";
import type { Source as PmSource } from "pmtiles";
import type {
  AnnotationData,
  DraftGeometry,
  DraftProps,
  ScreenPoint,
} from "./annotations.ts";
import { type EditorData, EMPTY_EDITOR } from "./editor.ts";
import { outsideMask } from "./geometry.ts";
import { drawImages } from "./images.ts";
import {
  ANNOTATION_HIT_LAYERS,
  EDITOR_HIT_LAYERS,
  filtersFor,
  GL,
  IMAGE_RATIO,
  type MapLayerId,
  SOURCES,
  VISIBILITY_LAYERS,
} from "./layers.ts";
import { mapPalette, type MapTheme } from "./palette.ts";
import { type OverlayData, singleArea } from "./overlays.ts";
import type { MultiPoly } from "./diagram.ts";
import type { PlayerData } from "./players.ts";
import type {
  FeatureCollection,
  MapScene,
  Position,
  StationState,
} from "./scene.ts";
import { withStationStates } from "./scene.ts";
import { type BasemapSource, buildStyle } from "./style.ts";
import type { ZoneData } from "./zones.ts";

export type Bbox = readonly [number, number, number, number];

export interface CameraState {
  readonly center: Position;
  readonly zoom: number;
  /** Degrees clockwise from north the top of the map points to. */
  readonly bearing: number;
}

/**
 * Space kept free around fitted bounds, in pixels: one number for every side,
 * or one per side (to keep the area clear of the map's controls).
 */
export type CameraPadding = number | PaddingSides;

/** Space kept clear on each side, for a sheet or a panel over the map. */
export interface PaddingSides {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export type CameraTarget =
  | { readonly bounds: Bbox; readonly padding?: CameraPadding | undefined }
  | {
    readonly center: Position;
    readonly zoom?: number | undefined;
    readonly bearing?: number | undefined;
  };

/** What a tap on the map hit, topmost first. */
export type MapHit =
  | { readonly kind: "station"; readonly id: string }
  | { readonly kind: "poi"; readonly id: string }
  | { readonly kind: "player"; readonly id: string }
  | { readonly kind: "zone"; readonly id: string }
  | { readonly kind: "annotation"; readonly id: string }
  /** A corner handle of the border being edited: the part and the corner. */
  | { readonly kind: "vertex"; readonly id: string; readonly index: number }
  /** The middle of an edge of that part: a corner can be inserted after `index`. */
  | { readonly kind: "midpoint"; readonly id: string; readonly index: number }
  /** A station of the map editor. */
  | { readonly kind: "editStation"; readonly id: string }
  | { readonly kind: "none" };

/** A station or a place, as feature state and the details know it. */
export interface PointRef {
  readonly kind: "station" | "poi";
  readonly id: string;
}

/** What a tap can hit. */
export type HitTarget = Exclude<MapHit["kind"], "none">;

/** A pointer on the map: where on the screen and where on the ground. */
export interface SurfacePointer {
  readonly point: ScreenPoint;
  readonly at: Position;
  /** A finger, not a mouse or a pen. */
  readonly touch?: boolean | undefined;
}

/**
 * What a component on the map (the annotation layer) hears. `tap` returns
 * `true` when it used the tap, and then the screen's `onTap` does not get it.
 * The `stroke*` calls get one-finger drags while the surface is in freehand
 * mode.
 */
export interface SurfaceListener {
  readonly tap?: ((pointer: SurfacePointer) => boolean) | undefined;
  /** The annotation under the mouse, or `undefined` (mouse only). */
  readonly hover?: ((id: string | undefined) => void) | undefined;
  readonly strokeStart?: ((pointer: SurfacePointer) => void) | undefined;
  readonly strokeMove?: ((pointer: SurfacePointer) => void) | undefined;
  readonly strokeEnd?: (() => void) | undefined;
  /** A second finger came down or the browser took the pointer. */
  readonly strokeCancel?: (() => void) | undefined;
  /**
   * A pointer went down outside freehand mode. Returning `true` takes the
   * drag (a corner handle): the map does not pan, and the `drag*` calls get
   * the pointer until it is up.
   */
  readonly dragStart?: ((pointer: SurfacePointer) => boolean) | undefined;
  readonly dragMove?: ((pointer: SurfacePointer) => void) | undefined;
  readonly dragEnd?: ((cancelled: boolean) => void) | undefined;
  /** The cursor over a point (mouse only), or `undefined` for the map's own. */
  readonly cursor?: ((point: ScreenPoint) => string | undefined) | undefined;
}

/** The words MapLibre puts on its own elements, from the message catalog. */
export interface SurfaceLabels {
  /** The name of the map for assistive technology. */
  readonly map: string;
}

export interface MapSurfaceOptions {
  readonly container: HTMLElement;
  readonly theme: MapTheme;
  readonly basemap: BasemapSource | null;
  readonly lang: string;
  readonly visible: ReadonlySet<MapLayerId>;
  readonly camera: CameraTarget;
  /** What overlays cover from the start (`setInsets`). */
  readonly insets?: PaddingSides | undefined;
  /** Gestures and keyboard. Off for a static view. */
  readonly interactive: boolean;
  /** No animated camera moves. */
  readonly reducedMotion: boolean;
  readonly labels: SurfaceLabels;
  readonly onCamera?: ((camera: CameraState) => void) | undefined;
  /** A tap that no component took: what is under it, and where on the ground. */
  readonly onTap?: ((hit: MapHit, at: Position) => void) | undefined;
  /** The person moved the map (drag, pinch, keys), as opposed to the code. */
  readonly onGesture?: (() => void) | undefined;
  /**
   * The station or place under the mouse changed (`undefined`: none). Never
   * on a device without hover.
   */
  readonly onHover?: ((hit: PointRef | undefined) => void) | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
  /** Called with the number of tiles loading, to show a loading state. */
  readonly onLoading?: ((loading: boolean) => void) | undefined;
  /**
   * `true` once everything given has been drawn (MapLibre's `idle`: tiles,
   * the game's data and symbol placement), `false` when new data is on its
   * way. Tiles can be in before the data is drawn, so this is what "done"
   * means for a picture or a test.
   */
  readonly onSettled?: ((settled: boolean) => void) | undefined;
}

export interface BenchmarkResult {
  readonly frames: number;
  readonly seconds: number;
  readonly fps: number;
  /** Frame rate of the slowest 5% of frames. */
  readonly worstFps: number;
  /** The longest gap between two frames, in milliseconds. */
  readonly longestFrameMs: number;
}

/** Space kept around the game area when the camera fits it, in pixels. */
export const FIT_PADDING = 32;

/**
 * Space kept around the game area when the camera fits it clear of the map's
 * overlays (`setInsets`): the overlays are already left out, so only a
 * small, even margin is added, in pixels.
 */
export const FIT_MARGIN = 14;

/** Zoom range the controls respect. */
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 19;

const MOVE_MS = 450;
/** Players move at most this often (02 §7.3: 2 per second). */
const PLAYER_FLUSH_MS = 500;

/** A PMTiles source over bytes in memory (the gallery, tests, a pack read whole). */
export function bytesSource(key: string, bytes: Uint8Array): PmSource {
  return {
    getKey: () => key,
    getBytes: (offset, length) => {
      const slice = bytes.slice(offset, offset + length);
      return Promise.resolve({ data: slice.buffer as ArrayBuffer });
    },
  };
}

const EMPTY = { type: "FeatureCollection", features: [] } as const;

type MapLibre = typeof import("maplibre-gl");
type Pm = typeof import("pmtiles");

let loaded: Promise<{ gl: MapLibre; pm: Pm }> | undefined;
let protocol: InstanceType<Pm["Protocol"]> | undefined;
let software: boolean | undefined;

/** A first, one-pixel draw slower than this means the GPU is the CPU. */
const SLOW_DRAW_MS = 150;

/** Where the answer is kept, so a reload does not ask again. */
const SLOW_GL_KEY = "jetlag.map.slowGl2";

/**
 * Times the first draw of one pixel with the plainest program. Only browsers
 * that hide the renderer (WebKit says "Apple GPU" or "WebKit WebGL") are
 * judged by it; a named renderer is believed, as Chrome's first shader
 * compile through the GPU process can pass this limit on real hardware: a GPU takes well under 100 ms, Mesa's llvmpipe about 300 ms as it
 * compiles the program for the CPU. It is as small as it can be: on a CPU
 * renderer this is time the page cannot use.
 */
function slowDraws(gl: WebGL2RenderingContext): boolean {
  const start = performance.now();
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram()!;
  gl.attachShader(
    program,
    shader(
      gl.VERTEX_SHADER,
      "#version 300 es\nvoid main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}",
    ),
  );
  gl.attachShader(
    program,
    shader(
      gl.FRAGMENT_SHADER,
      "#version 300 es\nprecision mediump float;out vec4 c;void main(){c=vec4(1.);}",
    ),
  );
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.viewport(0, 0, 1, 1);
  gl.drawArrays(gl.POINTS, 0, 1);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return performance.now() - start > SLOW_DRAW_MS;
}

/**
 * WebKit on Linux names every renderer "Apple GPU", which no Linux machine
 * has, so nothing can be told from it; and Mesa keeps compiled programs on
 * disk, so a first draw can be quick on the CPU too. There it counts as the
 * CPU: in practice that is a virtual machine or a test runner, and the map
 * is still a button press away.
 */
function hiddenOnLinux(renderer: string, platform: string): boolean {
  // The user agent claims a Mac there too; the platform does not.
  return /apple gpu/i.test(renderer) && /linux/i.test(platform);
}

/** Names that say a CPU renders. */
const SOFTWARE_NAME =
  /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render|mesa offscreen/i;

/** No name at all, or the one a browser gives to hide the GPU. */
function nameHidden(renderer: string): boolean {
  return /^\s*$|^apple gpu$|^webkit webgl$/i.test(renderer.trim());
}

/**
 * Whether the renderer is the CPU: by its name where the browser gives a
 * real one, else by `slowDraw`, which is only run when the name tells
 * nothing.
 */
export function decideSoftware(
  renderer: string,
  platform: string,
  slowDraw: () => boolean,
): boolean {
  if (SOFTWARE_NAME.test(renderer) || hiddenOnLinux(renderer, platform)) {
    return true;
  }
  if (!nameHidden(renderer)) return false;
  return slowDraw();
}

function storedAnswer(): boolean | undefined {
  try {
    const kept = localStorage.getItem(SLOW_GL_KEY);
    return kept === null ? undefined : kept === "1";
  } catch {
    return undefined;
  }
}

function keepAnswer(slow: boolean): void {
  try {
    localStorage.setItem(SLOW_GL_KEY, slow ? "1" : "0");
  } catch {
    // Not kept: the next page load asks again.
  }
}

/**
 * Whether WebGL runs on the CPU (SwiftShader, llvmpipe and the like): by the
 * renderer's name where the browser gives it, else by the cost of a first
 * draw. Asked once per device and kept.
 */
export function softwareGl(): boolean {
  if (software !== undefined) return software;
  const kept = storedAnswer();
  software = kept ?? false;
  if (kept !== undefined) return software;
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl === null) return software;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(
      info === null
        ? gl.getParameter(gl.RENDERER)
        : gl.getParameter(info.UNMASKED_RENDERER_WEBGL),
    );
    software = decideSoftware(
      renderer,
      navigator.platform,
      () => slowDraws(gl),
    );
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    keepAnswer(software);
  } catch {
    // No answer: draw as on a GPU.
  }
  return software;
}

function libraries(): Promise<{ gl: MapLibre; pm: Pm }> {
  // MapLibre finds its worker next to its own file, which a bundler moves.
  // The worker file is self-contained, so the bundler gives its URL instead.
  loaded ??= Promise.all([
    import("maplibre-gl"),
    import("pmtiles"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"),
  ]).then(([gl, pm, worker]) => {
    gl.setWorkerUrl(worker.default);
    // Each worker parses the whole worker bundle when it starts. A game map
    // is one city: two are plenty. MapLibre ends them when the last map goes,
    // so nothing of the map runs on a tab that does not show one.
    gl.setWorkerCount(2);
    protocol = new pm.Protocol();
    gl.addProtocol("pmtiles", protocol.tile);
    return { gl, pm };
  });
  return loaded;
}

export class MapSurface {
  readonly #map: GlMap;
  readonly #options: MapSurfaceOptions;
  #theme: MapTheme;
  #visible: ReadonlySet<MapLayerId>;
  #basemap: BasemapSource | null;
  #lang: string;
  #scene: MapScene | undefined;
  #stationStates: ReadonlyMap<string, StationState> = new Map();
  #players: PlayerData | undefined;
  #zones: ZoneData | undefined;
  #questions: OverlayData | undefined;
  #eliminated: MultiPoly = [];
  #candidates: MultiPoly = [];
  #annotations: AnnotationData | undefined;
  #draft: FeatureCollection<DraftGeometry, DraftProps> | undefined;
  #editor: EditorData = EMPTY_EDITOR;
  readonly #listeners = new Set<SurfaceListener>();
  #freehand = false;
  #hovered: string | undefined;
  /** The station or place under the mouse, ringed through feature state. */
  #hoverPoint: PointRef | undefined;
  /** The one whose details are open, ringed until they close. */
  #selectedPoint: PointRef | undefined;
  #hoverFrame: number | undefined;
  #settled = false;
  /**
   * Style changes asked for and not yet drawn. While one is pending, an `idle`
   * belongs to the old style and says nothing about the new one.
   */
  #restyling = 0;
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #playersDirty = false;
  #playersKey = "";
  #destroyed = false;
  #styleReady: Promise<void> = Promise.resolve();

  private constructor(map: GlMap, options: MapSurfaceOptions) {
    this.#map = map;
    this.#options = options;
    this.#theme = options.theme;
    this.#visible = options.visible;
    this.#basemap = options.basemap;
    this.#lang = options.lang;
  }

  /** Makes the map and waits until its style is in place. */
  static async create(options: MapSurfaceOptions): Promise<MapSurface> {
    const { gl, pm } = await libraries();
    registerBasemap(pm, options.basemap);
    const software = softwareGl();
    const camera = "bounds" in options.camera
      ? {
        bounds: [...options.camera.bounds] as [number, number, number, number],
        fitBoundsOptions: {
          padding: { ...padded(options.camera.padding ?? FIT_PADDING) },
        },
      }
      : {
        center: [...options.camera.center] as [number, number],
        zoom: options.camera.zoom ?? 13,
        bearing: options.camera.bearing ?? 0,
      };
    const map = new gl.Map({
      container: options.container,
      style: buildStyle({
        theme: options.theme,
        basemap: options.basemap,
        lang: options.lang,
        visible: options.visible,
      }),
      ...camera,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      interactive: options.interactive,
      attributionControl: false,
      // Multisampling and label fades cost little on a GPU and a great deal
      // when WebGL runs on the CPU (no GPU, or one the browser refused).
      canvasContextAttributes: { antialias: !software },
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
      locale: { "Map.Title": options.labels.map },
      // An animated move on the CPU is a run of slow frames: it jumps.
      reduceMotion: options.reducedMotion || software,
      fadeDuration: options.reducedMotion || software ? 0 : 150,
    });
    // Two-finger rotation stays (the compass resets it); nothing tilts.
    map.touchZoomRotate.enableRotation();
    const surface = new MapSurface(map, options);
    if (options.insets !== undefined) {
      surface.setInsets(options.insets);
      if ("bounds" in options.camera) surface.moveTo(options.camera, false);
    }
    await new Promise<void>((resolve, reject) => {
      map.once("load", () => resolve());
      map.once("error", (event) => reject(event.error));
    });
    surface.#installImages();
    surface.#wire();
    surface.#flush(true);
    return surface;
  }

  get map(): GlMap {
    return this.#map;
  }

  #wire(): void {
    const map = this.#map;
    const o = this.#options;
    map.on("moveend", () => o.onCamera?.(this.camera()));
    map.on("rotate", () => o.onCamera?.(this.camera()));
    map.on("error", (event) => o.onError?.(toError(event.error)));
    map.on("movestart", (event) => {
      if ("originalEvent" in event && event.originalEvent !== undefined) {
        o.onGesture?.();
      }
    });
    let busy = false;
    const loading = () => {
      const now = !map.areTilesLoaded();
      if (now !== busy) {
        busy = now;
        o.onLoading?.(now);
      }
    };
    map.on("dataloading", loading);
    map.on("idle", loading);
    map.on("sourcedata", loading);
    map.on("idle", () => this.#settle(true));
    map.on("dataloading", () => this.#settle(false));
    // The first `idle` can come before this listener; ask for another frame.
    map.triggerRepaint();
    map.on("click", (event) => {
      const pointer: SurfacePointer = {
        point: { x: event.point.x, y: event.point.y },
        at: [event.lngLat.lng, event.lngLat.lat],
      };
      for (const listener of this.#listeners) {
        if (listener.tap?.(pointer) === true) return;
      }
      o.onTap?.(this.#hit(event.point), pointer.at);
    });
    map.on("mousemove", (event) => {
      if (this.#hoverFrame !== undefined) return;
      const point = { x: event.point.x, y: event.point.y };
      this.#hoverFrame = requestAnimationFrame(() => {
        this.#hoverFrame = undefined;
        if (this.#destroyed) return;
        const hit = this.hitAt(point, ["annotation"]);
        const id = hit.kind === "annotation" ? hit.id : undefined;
        const over = this.#canHover && id === undefined && !this.#freehand
          ? this.hitAt(point, ["station", "poi"])
          : { kind: "none" as const };
        this.#hoverOver(
          over.kind === "station" || over.kind === "poi"
            ? { kind: over.kind, id: over.id }
            : undefined,
        );
        let wanted: string | undefined;
        for (const listener of this.#listeners) {
          wanted ??= listener.cursor?.(point);
        }
        map.getCanvas().style.cursor = this.#freehand
          ? "crosshair"
          : wanted !== undefined
          ? wanted
          : id === undefined && this.#hoverPoint === undefined
          ? ""
          : "pointer";
        if (id === this.#hovered) return;
        this.#hovered = id;
        for (const listener of this.#listeners) listener.hover?.(id);
      });
    });
    map.getCanvas().addEventListener("mouseleave", () => {
      this.#hoverOver(undefined);
      if (this.#hovered === undefined) return;
      this.#hovered = undefined;
      for (const listener of this.#listeners) listener.hover?.(undefined);
    });
    this.#wireStrokes();
    o.onCamera?.(this.camera());
  }

  /**
   * One-finger drags as strokes, while in freehand mode. Pointer events on the
   * canvas container cover mouse, pen and touch; the map's own drag is off
   * then, and two fingers still zoom (the stroke is dropped).
   */
  #wireStrokes(): void {
    const target = this.#map.getCanvasContainer();
    let active: number | undefined;
    const pointer = (event: PointerEvent): SurfacePointer => {
      const box = target.getBoundingClientRect();
      const point = { x: event.clientX - box.left, y: event.clientY - box.top };
      return {
        point,
        at: this.unproject(point),
        touch: event.pointerType === "touch",
      };
    };
    const cancel = () => {
      if (active === undefined) return;
      active = undefined;
      for (const listener of this.#listeners) listener.strokeCancel?.();
    };
    let dragging: SurfaceListener | undefined;
    let dragPointer: number | undefined;
    const endDrag = (cancelled: boolean) => {
      const listener = dragging;
      dragging = undefined;
      dragPointer = undefined;
      if (this.#options.interactive && !this.#freehand) {
        this.#map.dragPan.enable();
      }
      listener?.dragEnd?.(cancelled);
    };
    target.addEventListener("pointerdown", (event) => {
      if (!this.#freehand) {
        if (dragging !== undefined) {
          // A second finger while dragging a handle: drop the drag.
          endDrag(true);
          return;
        }
        if (!event.isPrimary || event.button !== 0) return;
        const at = pointer(event);
        for (const listener of this.#listeners) {
          if (listener.dragStart?.(at) === true) {
            dragging = listener;
            dragPointer = event.pointerId;
            this.#map.dragPan.disable();
            target.setPointerCapture(event.pointerId);
            return;
          }
        }
        return;
      }
      if (active !== undefined) {
        // A second finger: this is a pinch, not a line.
        cancel();
        return;
      }
      if (!event.isPrimary || event.button !== 0) return;
      active = event.pointerId;
      target.setPointerCapture(event.pointerId);
      const at = pointer(event);
      for (const listener of this.#listeners) listener.strokeStart?.(at);
    });
    target.addEventListener("pointermove", (event) => {
      if (dragging !== undefined && event.pointerId === dragPointer) {
        dragging.dragMove?.(pointer(event));
        return;
      }
      if (event.pointerId !== active) return;
      const at = pointer(event);
      for (const listener of this.#listeners) listener.strokeMove?.(at);
    });
    target.addEventListener("pointerup", (event) => {
      if (dragging !== undefined && event.pointerId === dragPointer) {
        endDrag(false);
        return;
      }
      if (event.pointerId !== active) return;
      active = undefined;
      for (const listener of this.#listeners) listener.strokeEnd?.();
    });
    target.addEventListener("pointercancel", (event) => {
      if (dragging !== undefined && event.pointerId === dragPointer) {
        endDrag(true);
      }
      if (event.pointerId === active) cancel();
    });
  }

  #settle(now: boolean): void {
    if (now && this.#restyling > 0) return;
    if (now === this.#settled) return;
    this.#settled = now;
    this.#options.onSettled?.(now);
  }

  /** Listens to taps, hovers and strokes. Returns the function that stops it. */
  listen(listener: SurfaceListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * How the map takes gestures while a drawing tool is on. `taps`: taps are
   * points, so a double tap does not zoom. `freehand`: a one-finger drag
   * draws (to the `stroke*` listeners) instead of moving the map; pinch
   * still zooms. `none` gives the map its gestures back.
   */
  setDrawing(mode: "none" | "taps" | "freehand"): void {
    if (this.#destroyed) return;
    const map = this.#map;
    const freehand = mode === "freehand";
    this.#freehand = freehand;
    const interactive = this.#options.interactive;
    if (freehand) map.dragPan.disable();
    else if (interactive) map.dragPan.enable();
    if (mode !== "none") map.doubleClickZoom.disable();
    else if (interactive) map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = freehand ? "crosshair" : "";
    // Touch scrolling of the page would take the stroke.
    map.getCanvasContainer().style.touchAction = freehand ? "none" : "";
  }

  /** Only a device with a mouse or a pen hovers: a touch never rings. */
  get #canHover(): boolean {
    return typeof matchMedia === "function" &&
      matchMedia("(hover: hover)").matches;
  }

  #pointState(point: PointRef | undefined, key: string, on: boolean): void {
    if (point === undefined) return;
    const source = point.kind === "station" ? SOURCES.stations : SOURCES.pois;
    if (this.#map.getSource(source) === undefined) return;
    this.#map.setFeatureState({ source, id: point.id }, { [key]: on });
  }

  #hoverOver(point: PointRef | undefined): void {
    const was = this.#hoverPoint;
    if (was?.kind === point?.kind && was?.id === point?.id) return;
    this.#pointState(was, "hover", false);
    this.#hoverPoint = point;
    this.#pointState(point, "hover", true);
    this.#options.onHover?.(point);
  }

  /**
   * Rings the station or place whose details are open (`undefined`: none).
   * The ring stays while they are open.
   */
  setSelected(point: PointRef | undefined): void {
    const was = this.#selectedPoint;
    if (was?.kind === point?.kind && was?.id === point?.id) return;
    this.#pointState(was, "selected", false);
    this.#selectedPoint = point;
    this.#pointState(point, "selected", true);
  }

  /** Where a ground position is on the screen. */
  project(at: Position): ScreenPoint {
    const p = this.#map.project([at[0], at[1]]);
    return { x: p.x, y: p.y };
  }

  /** How many stations or places are drawn on screen now, for tests and reports. */
  drawnCount(kind: "stations" | "pois"): number {
    const layer = kind === "stations" ? GL.stations : GL.pois;
    if (this.#map.getLayer(layer) === undefined) return 0;
    return this.#map.queryRenderedFeatures({ layers: [layer] }).length;
  }

  /** The ground position under a screen point. */
  unproject(point: ScreenPoint): Position {
    const at = this.#map.unproject([point.x, point.y]);
    return [at.lng, at.lat];
  }

  /**
   * What is under a screen point, among `targets`. Players come first, then
   * annotations, stations, places and zones.
   */
  hitAt(
    point: ScreenPoint,
    targets: readonly HitTarget[],
    radius = 14,
  ): MapHit {
    const box: [[number, number], [number, number]] = [
      [point.x - radius, point.y - radius],
      [point.x + radius, point.y + radius],
    ];
    const layersOf: Record<HitTarget, readonly string[]> = {
      vertex: [EDITOR_HIT_LAYERS.vertex],
      midpoint: [EDITOR_HIT_LAYERS.midpoint],
      player: [GL.players],
      annotation: ANNOTATION_HIT_LAYERS,
      editStation: [EDITOR_HIT_LAYERS.station],
      station: [GL.stations],
      poi: [GL.pois],
      zone: [GL.zonesFill],
    };
    const order: readonly HitTarget[] = [
      "vertex",
      "midpoint",
      "player",
      "annotation",
      "editStation",
      "station",
      "poi",
      "zone",
    ];
    const kindOf = new Map<string, HitTarget>();
    for (const t of order) {
      if (!targets.includes(t)) continue;
      for (const id of layersOf[t]) kindOf.set(id, t);
    }
    const present = [...kindOf.keys()].filter(
      (id) => this.#map.getLayer(id) !== undefined,
    );
    if (present.length === 0) return { kind: "none" };
    const features = this.#map.queryRenderedFeatures(box, { layers: present });
    // By target first, then in the order MapLibre found them (topmost first).
    let best:
      | { kind: HitTarget; id: string; index: number; rank: number }
      | undefined;
    for (const f of features) {
      const kind = kindOf.get(f.layer.id);
      if (kind === undefined) continue;
      const rank = order.indexOf(kind);
      if (best === undefined || rank < best.rank) {
        const handle = kind === "vertex" || kind === "midpoint";
        best = {
          kind,
          id: String(
            (handle ? f.properties["partId"] : f.properties["id"]) ?? f.id ??
              "",
          ),
          index: Number(f.properties["index"] ?? 0),
          rank,
        };
      }
    }
    if (best === undefined) return { kind: "none" };
    return best.kind === "vertex" || best.kind === "midpoint"
      ? { kind: best.kind, id: best.id, index: best.index }
      : { kind: best.kind, id: best.id };
  }

  #hit(point: ScreenPoint): MapHit {
    return this.hitAt(point, ["player", "station", "poi", "zone"]);
  }

  #installImages(): void {
    const palette = mapPalette(this.#theme);
    for (const { name, image, stretch } of drawImages(palette)) {
      if (this.#map.hasImage(name)) this.#map.removeImage(name);
      this.#map.addImage(name, image, {
        pixelRatio: IMAGE_RATIO,
        ...(stretch === undefined ? {} : stretch),
      });
    }
  }

  #source(name: string): GeoJSONSource | undefined {
    return this.#map.getSource<GeoJSONSource>(name);
  }

  /** Sends everything held to the sources. Players only when `all` or dirty. */
  #flush(all: boolean): void {
    if (this.#destroyed) return;
    const scene = this.#scene;
    if (all && scene !== undefined) {
      this.#source(SOURCES.border)?.setData(scene.border as never);
      this.#source(SOURCES.mask)?.setData(outsideMask(scene.border) as never);
      this.#source(SOURCES.exclusions)?.setData(scene.exclusions as never);
      this.#source(SOURCES.divisions)?.setData(scene.divisions as never);
      this.#source(SOURCES.transit)?.setData(scene.transit as never);
      this.#source(SOURCES.metro)?.setData(scene.metro as never);
      this.#source(SOURCES.pois)?.setData(scene.pois as never);
      this.#source(SOURCES.stations)?.setData(
        withStationStates(scene.stations, this.#stationStates) as never,
      );
    }
    if (all && this.#zones !== undefined) {
      this.#source(SOURCES.zones)?.setData(this.#zones.areas as never);
      this.#source(SOURCES.zoneLabels)?.setData(this.#zones.labels as never);
    }
    if (all) this.#flushOverlays();
    if (all) this.#flushAnnotations();
    if (all) this.#flushEditor();
    if ((all || this.#playersDirty) && this.#players !== undefined) {
      this.#source(SOURCES.players)?.setData(this.#players.points as never);
      this.#source(SOURCES.halos)?.setData(this.#players.halos as never);
      this.#playersDirty = false;
    }
  }

  #flushOverlays(): void {
    const q = this.#questions;
    this.#source(SOURCES.qAreas)?.setData((q?.areas ?? EMPTY) as never);
    this.#source(SOURCES.qLines)?.setData((q?.lines ?? EMPTY) as never);
    this.#source(SOURCES.qPoints)?.setData((q?.points ?? EMPTY) as never);
    this.#source(SOURCES.qLabels)?.setData((q?.labels ?? EMPTY) as never);
    // Outside the game area is out of play as well, and looks it: the same
    // hatch, so nothing outside the border reads as still possible.
    const outside = this.#scene === undefined || this.#eliminated.length === 0
      ? []
      : outsideMask(this.#scene.border).features.map((f) =>
        f.geometry.coordinates as unknown as MultiPoly[number]
      );
    this.#source(SOURCES.eliminated)?.setData(
      singleArea([...this.#eliminated, ...outside]) as never,
    );
    this.#source(SOURCES.candidates)?.setData(
      singleArea(this.#candidates) as never,
    );
  }

  #flushAnnotations(): void {
    if (this.#destroyed) return;
    const a = this.#annotations;
    this.#source(SOURCES.annAreas)?.setData((a?.areas ?? EMPTY) as never);
    this.#source(SOURCES.annLines)?.setData((a?.lines ?? EMPTY) as never);
    this.#source(SOURCES.annPoints)?.setData((a?.points ?? EMPTY) as never);
    this.#source(SOURCES.annDraft)?.setData((this.#draft ?? EMPTY) as never);
  }

  /** The seekers' annotations (02 §4.6). */
  setAnnotations(data: AnnotationData): void {
    this.#annotations = data;
    this.#flushAnnotations();
  }

  #flushEditor(): void {
    if (this.#destroyed) return;
    const e = this.#editor;
    this.#source(SOURCES.edAreas)?.setData(e.areas as never);
    this.#source(SOURCES.edEdges)?.setData(e.edges as never);
    this.#source(SOURCES.edHandles)?.setData(e.handles as never);
    this.#source(SOURCES.edStations)?.setData(e.stations as never);
  }

  /** The map editor's border, handles and stations (`editorData`). */
  setEditor(data: EditorData): void {
    this.#editor = data;
    this.#flushEditor();
  }

  /** The drawing in progress (`draftData`). */
  setDraft(data: FeatureCollection<DraftGeometry, DraftProps>): void {
    this.#draft = data;
    if (this.#destroyed) return;
    this.#source(SOURCES.annDraft)?.setData(data as never);
  }

  /** Question geometry as the rulebook diagrams draw it (04 §5.7). */
  setQuestions(data: OverlayData): void {
    this.#questions = data;
    this.#flushOverlays();
  }

  /** What the questions have ruled out, as the area to hatch. */
  setEliminated(area: MultiPoly): void {
    this.#eliminated = area;
    this.#flushOverlays();
  }

  /** The edge of what is still possible. */
  setCandidates(area: MultiPoly): void {
    this.#candidates = area;
    this.#flushOverlays();
  }

  setScene(scene: MapScene): void {
    this.#scene = scene;
    this.#flush(true);
  }

  /** The state of some stations (elimination, selection, marks). */
  setStationStates(states: ReadonlyMap<string, StationState>): void {
    this.#stationStates = states;
    const scene = this.#scene;
    if (scene === undefined) return;
    this.#source(SOURCES.stations)?.setData(
      withStationStates(scene.stations, states) as never,
    );
  }

  /** Players are sent at most twice a second; the last call before a send wins. */
  setPlayers(data: PlayerData): void {
    // The view sends the players with every tick of the clock. The same data
    // again (no players, or no age that changed) would only redraw the map,
    // which on a phone or in software GL is the expensive part.
    const key = JSON.stringify(data);
    if (key === this.#playersKey) return;
    this.#playersKey = key;
    this.#players = data;
    this.#playersDirty = true;
    if (this.#flushTimer !== undefined) return;
    this.#flush(false);
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined;
      if (this.#playersDirty) this.#flush(false);
    }, PLAYER_FLUSH_MS);
  }

  setZones(data: ZoneData): void {
    this.#zones = data;
    this.#source(SOURCES.zones)?.setData(data.areas as never);
    this.#source(SOURCES.zoneLabels)?.setData(data.labels as never);
  }

  setVisible(visible: ReadonlySet<MapLayerId>): void {
    this.#visible = visible;
    const map = this.#map;
    for (const [id, layers] of Object.entries(VISIBILITY_LAYERS)) {
      const value = visible.has(id as MapLayerId) ? "visible" : "none";
      for (const layer of layers ?? []) {
        if (map.getLayer(layer) !== undefined) {
          map.setLayoutProperty(layer, "visibility", value);
        }
      }
    }
    for (const [layer, filter] of Object.entries(filtersFor(visible))) {
      if (map.getLayer(layer) !== undefined) map.setFilter(layer, filter);
    }
  }

  /** Changes the theme or the basemap: the style is built again. */
  setStyle(
    next: {
      theme?: MapTheme;
      basemap?: BasemapSource | null;
      lang?: string;
    },
  ): Promise<void> {
    const theme = next.theme ?? this.#theme;
    const basemap = next.basemap === undefined ? this.#basemap : next.basemap;
    const lang = next.lang ?? this.#lang;
    if (
      theme === this.#theme && basemap === this.#basemap && lang === this.#lang
    ) return this.#styleReady;
    this.#theme = theme;
    this.#basemap = basemap;
    this.#lang = lang;
    // A new style draws everything again. Until it is in, with its images and
    // data, the map is not settled: the old style can still go idle while the
    // new one is being built.
    this.#restyling++;
    this.#settle(false);
    this.#styleReady = this.#styleReady.then(async () => {
      if (this.#destroyed) return;
      const { pm } = await libraries();
      registerBasemap(pm, basemap);
      const map = this.#map;
      const done = new Promise<void>((resolve) =>
        map.once("style.load", () => resolve())
      );
      map.setStyle(
        buildStyle({ theme, basemap, lang, visible: this.#visible }),
        { diff: false },
      );
      await done;
      this.#installImages();
      this.#flush(true);
      // A new style starts without feature state: ring the selected again.
      this.#pointState(this.#selectedPoint, "selected", true);
    }).finally(() => {
      this.#restyling--;
      // The `idle` after the new style's first frame settles the map.
      if (!this.#destroyed) this.#map.triggerRepaint();
    });
    return this.#styleReady;
  }

  camera(): CameraState {
    const center = this.#map.getCenter();
    return {
      center: [center.lng, center.lat],
      zoom: this.#map.getZoom(),
      bearing: this.#map.getBearing(),
    };
  }

  /**
   * Calls `listener` with the camera on every frame the view changes (pan,
   * zoom, rotate, animated or not), for what follows the view as it moves,
   * such as a scale bar. Returns the way to stop.
   */
  watchView(listener: (camera: CameraState) => void): () => void {
    const map = this.#map;
    const changed = (): void => listener(this.camera());
    map.on("move", changed);
    return () => {
      if (!this.#destroyed) map.off("move", changed);
    };
  }

  /**
   * The part of the map that overlays cover on each side, in pixels
   * (MapLibre's padding). A fit frames its bounds in the rest, and a move to
   * a point centres it there. What is on screen stays where it is.
   */
  setInsets(insets: PaddingSides): void {
    const map = this.#map;
    const now = map.getPadding();
    if (
      now.top === insets.top && now.right === insets.right &&
      now.bottom === insets.bottom && now.left === insets.left
    ) {
      return;
    }
    const canvas = map.getCanvas();
    const x = insets.left +
      (canvas.clientWidth - insets.left - insets.right) / 2;
    const y = insets.top +
      (canvas.clientHeight - insets.top - insets.bottom) / 2;
    map.jumpTo({ padding: { ...insets }, center: map.unproject([x, y]) });
  }

  /** Moves the camera. A reduced-motion surface jumps. */
  moveTo(target: CameraTarget, animate = true): void {
    const duration = animate && !this.#options.reducedMotion && !softwareGl()
      ? MOVE_MS
      : 0;
    if ("bounds" in target) {
      this.#map.fitBounds(
        [[target.bounds[0], target.bounds[1]], [
          target.bounds[2],
          target.bounds[3],
        ]],
        {
          padding: this.#fitting(padded(target.padding ?? FIT_PADDING)),
          duration,
          bearing: 0,
          maxZoom: 17,
        },
      );
      return;
    }
    this.#map.easeTo({
      center: [target.center[0], target.center[1]],
      ...(target.zoom === undefined ? {} : { zoom: target.zoom }),
      ...(target.bearing === undefined ? {} : { bearing: target.bearing }),
      duration,
    });
  }

  /**
   * Padding that leaves room to fit something: a sheet taller than the map
   * leaves a strip at the top, never nothing. The insets (`setInsets`) are
   * taken off first.
   */
  #fitting(p: PaddingSides): PaddingSides {
    const canvas = this.#map.getCanvas();
    const { top = 0, bottom = 0, left = 0, right = 0 } = this.#map.getPadding();
    const room = (size: number, a: number, b: number): number =>
      a + b <= size - 64 ? 1 : Math.max(0, (size - 64) / (a + b));
    const v = room(
      Math.max(0, canvas.clientHeight - top - bottom),
      p.top,
      p.bottom,
    );
    const h = room(
      Math.max(0, canvas.clientWidth - left - right),
      p.left,
      p.right,
    );
    return {
      top: p.top * v,
      bottom: p.bottom * v,
      left: p.left * h,
      right: p.right * h,
    };
  }

  zoomBy(delta: number): void {
    const duration = this.#options.reducedMotion ? 0 : 250;
    this.#map.easeTo({ zoom: this.#map.getZoom() + delta, duration });
  }

  resetNorth(): void {
    this.#map.easeTo({
      bearing: 0,
      duration: this.#options.reducedMotion ? 0 : 250,
    });
  }

  resize(): void {
    this.#map.resize();
  }

  /** Resolves when the map has drawn everything it has loaded. */
  idle(): Promise<void> {
    const map = this.#map;
    if (!map.isMoving() && map.areTilesLoaded() && !map.isZooming()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => map.once("idle", () => resolve()));
  }

  /**
   * Pans and zooms along a fixed path for `durationMs` and reports the frame
   * rate of what MapLibre drew. For the large-game fixture (spike S1).
   */
  benchmark(bounds: Bbox, durationMs: number): Promise<BenchmarkResult> {
    const map = this.#map;
    const [w, s, e, n] = bounds;
    const cx = (w + e) / 2;
    const cy = (s + n) / 2;
    const rx = (e - w) / 3;
    const ry = (n - s) / 3;
    const times: number[] = [];
    const onRender = () => times.push(performance.now());
    map.on("render", onRender);
    const started = performance.now();
    return new Promise((resolve) => {
      const step = () => {
        const t = (performance.now() - started) / durationMs;
        if (t >= 1 || this.#destroyed) {
          map.off("render", onRender);
          const gaps = times.slice(1).map((time, i) => time - times[i]!);
          const sorted = [...gaps].sort((a, b) => b - a);
          const worst = sorted.slice(
            0,
            Math.max(1, Math.ceil(sorted.length * 0.05)),
          );
          const worstMs = worst.reduce((sum, g) => sum + g, 0) / worst.length;
          const seconds = (times.at(-1)! - times[0]!) / 1000;
          resolve({
            frames: times.length,
            seconds,
            fps: seconds > 0 ? (times.length - 1) / seconds : 0,
            worstFps: worstMs > 0 ? 1000 / worstMs : 0,
            longestFrameMs: sorted[0] ?? 0,
          });
          return;
        }
        const angle = t * Math.PI * 4;
        map.jumpTo({
          center: [cx + Math.cos(angle) * rx, cy + Math.sin(angle * 0.75) * ry],
          zoom: 13 + Math.sin(angle * 0.5) * 2,
        });
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  destroy(): void {
    this.#destroyed = true;
    this.#listeners.clear();
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    if (this.#hoverFrame !== undefined) cancelAnimationFrame(this.#hoverFrame);
    this.#map.remove();
  }
}

function padded(padding: CameraPadding): PaddingSides {
  return typeof padding === "number"
    ? { top: padding, bottom: padding, left: padding, right: padding }
    : padding;
}

function toError(error: { message: string }): Error {
  return error instanceof Error ? error : new Error(error.message);
}

/** Registers the basemap archive with the protocol, by its source or its URL. */
function registerBasemap(pm: Pm, basemap: BasemapSource | null): void {
  // A hosted provider's tiles come over plain HTTP, not the protocol.
  if (
    basemap === null || basemap.schema === "openmaptiles" ||
    protocol === undefined
  ) return;
  const source = basemap.source ?? new pm.FetchSource(basemap.url);
  protocol.add(new pm.PMTiles(source));
}
