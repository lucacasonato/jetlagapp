// MapSurface: the one map renderer (V2-1, 02 §7.1). MapLibre GL JS in the page,
// the basemap from a PMTiles archive through the `pmtiles` protocol, the
// game's layers as GL layers over a few GeoJSON sources. Screens and design
// system components talk to this and never to MapLibre.
//
// MapLibre is loaded when the first surface is made, so a screen without a
// map does not pay for it.

import type {
  GeoJSONSource,
  Map as GlMap,
  MapGeoJSONFeature,
} from "maplibre-gl";
import type { Source as PmSource } from "pmtiles";
import { outsideMask } from "./geometry.ts";
import { drawImages } from "./images.ts";
import {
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
import type { MapScene, Position, StationState } from "./scene.ts";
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

export type CameraTarget =
  | { readonly bounds: Bbox; readonly padding?: number | undefined }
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
  | { readonly kind: "none" };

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
  /** Gestures and keyboard. Off for a static view. */
  readonly interactive: boolean;
  /** No animated camera moves. */
  readonly reducedMotion: boolean;
  readonly labels: SurfaceLabels;
  readonly onCamera?: ((camera: CameraState) => void) | undefined;
  readonly onTap?: ((hit: MapHit) => void) | undefined;
  /** The person moved the map (drag, pinch, keys), as opposed to the code. */
  readonly onGesture?: (() => void) | undefined;
  readonly onError?: ((error: Error) => void) | undefined;
  /** Called with the number of tiles loading, to show a loading state. */
  readonly onLoading?: ((loading: boolean) => void) | undefined;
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

function libraries(): Promise<{ gl: MapLibre; pm: Pm }> {
  // MapLibre finds its worker next to its own file, which a bundler moves.
  // The worker file is self-contained, so the bundler gives its URL instead.
  loaded ??= Promise.all([
    import("maplibre-gl"),
    import("pmtiles"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"),
  ]).then(([gl, pm, worker]) => {
    gl.setWorkerUrl(worker.default);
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
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #playersDirty = false;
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
    const camera = "bounds" in options.camera
      ? {
        bounds: [...options.camera.bounds] as [number, number, number, number],
        fitBoundsOptions: { padding: options.camera.padding ?? FIT_PADDING },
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
      canvasContextAttributes: { antialias: true },
      maxPitch: 0,
      pitchWithRotate: false,
      dragRotate: false,
      touchPitch: false,
      locale: { "Map.Title": options.labels.map },
      reduceMotion: options.reducedMotion,
      fadeDuration: options.reducedMotion ? 0 : 150,
    });
    // Two-finger rotation stays (the compass resets it); nothing tilts.
    map.touchZoomRotate.enableRotation();
    const surface = new MapSurface(map, options);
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
    map.on("click", (event) => o.onTap?.(this.#hit(event.point)));
    o.onCamera?.(this.camera());
  }

  #hit(point: { x: number; y: number }): MapHit {
    const radius = 14;
    const box: [[number, number], [number, number]] = [
      [point.x - radius, point.y - radius],
      [point.x + radius, point.y + radius],
    ];
    const present = [GL.players, GL.stations, GL.pois, GL.zonesFill].filter(
      (id) => this.#map.getLayer(id) !== undefined,
    );
    const features = this.#map.queryRenderedFeatures(box, { layers: present });
    const first: MapGeoJSONFeature | undefined = features[0];
    if (first === undefined) return { kind: "none" };
    const id = String(first.properties["id"] ?? first.id ?? "");
    switch (first.layer.id) {
      case GL.players:
        return { kind: "player", id };
      case GL.stations:
        return { kind: "station", id };
      case GL.pois:
        return { kind: "poi", id };
      default:
        return { kind: "zone", id };
    }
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

  /** Moves the camera. A reduced-motion surface jumps. */
  moveTo(target: CameraTarget, animate = true): void {
    const duration = animate && !this.#options.reducedMotion ? MOVE_MS : 0;
    if ("bounds" in target) {
      this.#map.fitBounds(
        [[target.bounds[0], target.bounds[1]], [
          target.bounds[2],
          target.bounds[3],
        ]],
        {
          padding: target.padding ?? FIT_PADDING,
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
    if (this.#flushTimer !== undefined) clearTimeout(this.#flushTimer);
    this.#map.remove();
  }
}

function toError(error: { message: string }): Error {
  return error instanceof Error ? error : new Error(error.message);
}

/** Registers the basemap archive with the protocol, by its source or its URL. */
function registerBasemap(pm: Pm, basemap: BasemapSource | null): void {
  if (basemap === null || protocol === undefined) return;
  const source = basemap.source ?? new pm.FetchSource(basemap.url);
  protocol.add(new pm.PMTiles(source));
}
