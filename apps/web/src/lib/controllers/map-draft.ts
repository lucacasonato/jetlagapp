// The map editor's draft (02 §1.1, §1.12), as pure functions: the parts of
// the draft document the SCR-04a steps edit, the patches that change them,
// and the views the DS-11 panels take. The controller (`map-editor.ts`) holds
// the document, sends the patches and reads the build; nothing here talks to
// the api.
//
// The document is the `BuildInputs` of the maps protocol with every field
// optional (`server/src/maps/draft-doc.ts`). The border is kept as the shapes
// the author drew, with `bbox` the box around the areas; station decisions
// are written by the curation routes into `transit.overrides`.
import type { PatchOp } from "@jetlag/api";
import {
  areaM2,
  type BasemapSource,
  type BorderPart,
  type BorderPartMode,
  borderResult,
  hostedBasemap,
  hostedCredits,
  type MapScene,
  type MultiPoly,
  type Position,
  TRANSIT_MODES,
  type TransitMode,
} from "@jetlag/map";
import type {
  BorderPartView,
  BoundaryResult,
  BuildView,
  ExcludeReason,
  MapAttributionEntry,
  MsgRef,
  StationView,
  TransitSystemView,
  ValidationEntry,
} from "@jetlag/ui";

type Json =
  | string
  | number
  | boolean
  | null
  | Json[]
  | { [key: string]: Json };

// ---- The document ----

export interface DraftShape {
  readonly id: string;
  readonly mode: BorderPartMode;
  readonly ring: readonly Position[];
  readonly name?: string | undefined;
}

export interface DraftExclusion {
  readonly id: string;
  readonly ring: readonly Position[];
  readonly label?: string | undefined;
}

export interface DraftFeed {
  readonly catalog: string;
  readonly feedId: string;
  readonly [key: string]: unknown;
}

export interface StationOverride {
  readonly ref: string;
  readonly rename?: string | undefined;
  readonly move?: { readonly lon: number; readonly lat: number } | undefined;
  readonly remove?: { readonly reason: string } | undefined;
}

export interface ManualStation {
  readonly id: string;
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
  readonly modes: readonly TransitMode[];
}

export interface DraftTransit {
  readonly modes?: readonly TransitMode[] | undefined;
  readonly feeds?: readonly DraftFeed[] | undefined;
  readonly osm?: { readonly enabled?: boolean | undefined } | undefined;
  readonly overrides?: {
    readonly stations?: readonly StationOverride[] | undefined;
    readonly merges?:
      | readonly { readonly refs: readonly string[] }[]
      | undefined;
    readonly added?: readonly ManualStation[] | undefined;
    readonly [key: string]: unknown;
  } | undefined;
  readonly [key: string]: unknown;
}

/** The fields of the draft document the editor reads. */
export interface DraftDoc {
  readonly region?: string | undefined;
  readonly primaryTimeZone?: string | undefined;
  readonly basemapBuild?: string | undefined;
  readonly border?: {
    readonly bbox: readonly [number, number, number, number];
    readonly shapes?: readonly DraftShape[] | undefined;
  } | undefined;
  readonly exclusions?: readonly DraftExclusion[] | undefined;
  readonly transit?: DraftTransit | undefined;
  readonly [key: string]: unknown;
}

/** A Geofabrik region path, as the protocol checks it. */
export const REGION_PATTERN = /^[a-z0-9_-]+(\/[a-z0-9_-]+)*$/;

/**
 * The basemap a new draft pins (`MapDraft.basemapBuild`, 02 §2.8). The
 * pipeline needs one; the newest Protomaps build is not known to the client.
 */
export const DEFAULT_BASEMAP_BUILD = "20261222";

// ---- Patches ----

function unescape(segment: string): string {
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * `doc` with `ops` applied (RFC 6902 `add`, `replace`, `remove` on JSON
 * Pointers), as the server applies them. The inputs are not changed.
 */
export function applyPatch(
  doc: Readonly<Record<string, unknown>>,
  ops: readonly PatchOp[],
): Record<string, unknown> {
  const root = clone(doc) as Record<string, unknown>;
  for (const op of ops) {
    const segments = op.path.split("/").slice(1).map(unescape);
    if (segments.length === 0) continue;
    let parent: unknown = root;
    for (const segment of segments.slice(0, -1)) {
      const next = Array.isArray(parent)
        ? parent[Number(segment)]
        : (parent as Record<string, unknown>)[segment];
      if (next === undefined || next === null || typeof next !== "object") {
        throw new RangeError(`no parent at ${op.path}`);
      }
      parent = next;
    }
    const last = segments.at(-1)!;
    if (Array.isArray(parent)) {
      const index = last === "-" ? parent.length : Number(last);
      if (op.op === "add") parent.splice(index, 0, clone(op.value));
      else if (op.op === "replace") parent[index] = clone(op.value);
      else parent.splice(index, 1);
    } else {
      const object = parent as Record<string, unknown>;
      if (op.op === "remove") delete object[last];
      else object[last] = clone(op.value);
    }
  }
  return root;
}

const add = (path: string, value: unknown): PatchOp => ({
  op: "add",
  path,
  value: value as Json,
});

/** The box round the areas of a border, or `undefined` without one. */
export function bboxOf(
  shapes: readonly DraftShape[],
): [number, number, number, number] | undefined {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const shape of shapes) {
    if (shape.mode !== "add") continue;
    for (const [lon, lat] of shape.ring) {
      w = Math.min(w, lon);
      e = Math.max(e, lon);
      s = Math.min(s, lat);
      n = Math.max(n, lat);
    }
  }
  if (!(w < e && s < n)) return undefined;
  return [w, s, e, n];
}

/** Sets the border's shapes, and the box round them. */
export function borderPatch(
  doc: DraftDoc,
  parts: readonly BorderPartView[],
): PatchOp[] {
  const shapes: DraftShape[] = parts.map((p) => ({
    id: p.id,
    mode: p.mode,
    ring: p.ring.map(([lon, lat]) => [lon, lat] as Position),
    ...(p.name === undefined ? {} : { name: p.name }),
  }));
  const bbox = bboxOf(shapes);
  if (bbox === undefined) {
    return doc.border === undefined ? [] : [{ op: "remove", path: "/border" }];
  }
  return [add("/border", { bbox, shapes })];
}

export function exclusionsPatch(
  zones: readonly DraftExclusion[],
): PatchOp[] {
  return [
    add(
      "/exclusions",
      zones.map((z) => ({
        id: z.id,
        ring: z.ring.map(([lon, lat]) => [lon, lat]),
        ...(z.label === undefined || z.label.trim() === ""
          ? {}
          : { label: z.label.trim() }),
      })),
    ),
  ];
}

/** Region and time zone (the Basics step). A draft also needs a basemap build. */
export function basicsPatch(
  doc: DraftDoc,
  change: { region?: string; primaryTimeZone?: string },
): PatchOp[] {
  const ops: PatchOp[] = [];
  if (change.region !== undefined) ops.push(add("/region", change.region));
  if (change.primaryTimeZone !== undefined) {
    ops.push(add("/primaryTimeZone", change.primaryTimeZone));
  }
  if (doc.basemapBuild === undefined) {
    ops.push(add("/basemapBuild", DEFAULT_BASEMAP_BUILD));
  }
  return ops;
}

function transitOf(doc: DraftDoc): Record<string, unknown> {
  return clone((doc.transit ?? {}) as Record<string, unknown>);
}

export function modesPatch(
  doc: DraftDoc,
  mode: TransitMode,
  on: boolean,
): PatchOp[] {
  const current = new Set(doc.transit?.modes ?? TRANSIT_MODES);
  if (on) current.add(mode);
  else current.delete(mode);
  // A build needs one mode at least.
  if (current.size === 0) return [];
  const modes = TRANSIT_MODES.filter((m) => current.has(m));
  return [add("/transit", { ...transitOf(doc), modes })];
}

/** Turns a system on or off: OpenStreetMap, or one GTFS feed. */
export function systemPatch(
  doc: DraftDoc,
  systemId: string,
  included: boolean,
): PatchOp[] {
  const transit = transitOf(doc);
  if (systemId === OSM_SYSTEM) {
    return [add("/transit", { ...transit, osm: { enabled: included } })];
  }
  if (included) return [];
  const feeds = (doc.transit?.feeds ?? []).filter((f) =>
    feedSystemId(f) !== systemId
  );
  return [add("/transit", { ...transit, feeds })];
}

// ---- What the panels show ----

/** A station of the map the editor shows: from the last build. */
export interface MapStation {
  readonly id: string;
  readonly name: string;
  readonly at: Position;
  readonly modes: readonly TransitMode[];
}

export interface MapLine {
  readonly id: string;
  readonly name: string;
  readonly colour: string;
  readonly mode: TransitMode;
  readonly source: "gtfs" | "osm";
  readonly stations: readonly string[];
}

/** What the editor reads from a build's bundle. */
export interface EditorMapData {
  readonly stations: readonly MapStation[];
  readonly lines: readonly MapLine[];
}

export const OSM_SYSTEM = "osm";
const GTFS_PREFIX = "gtfs:";

function feedSystemId(feed: DraftFeed): string {
  return `${GTFS_PREFIX}${feed.catalog}:${feed.feedId}`;
}

/**
 * The transit systems of the map, from the last build: the GTFS lines under
 * the selected feeds (one system for all of them when there are several,
 * since the bundle does not say which feed a line is from), and the
 * OpenStreetMap lines. A system that is off has no lines in the build.
 */
export function transitSystems(
  data: EditorMapData | undefined,
  doc: DraftDoc,
): TransitSystemView[] {
  const lines = data?.lines ?? [];
  const view = (source: "gtfs" | "osm") =>
    lines.filter((l) => l.source === source).map((l) => ({
      id: l.id,
      name: l.name,
      colour: l.colour,
      mode: l.mode,
      stationCount: l.stations.length,
      included: true,
    }));
  const systems: TransitSystemView[] = [];
  const feeds = doc.transit?.feeds ?? [];
  const gtfs = view("gtfs");
  feeds.forEach((feed, i) => {
    systems.push({
      id: feedSystemId(feed),
      name: feed.feedId,
      source: "gtfs",
      lines: i === 0 ? gtfs : [],
    });
  });
  // Lines from feeds the draft does not name (the catalog's defaults).
  if (feeds.length === 0 && gtfs.length > 0) {
    systems.push({
      id: "gtfs",
      name: doc.region ?? "gtfs",
      source: "gtfs",
      lines: gtfs,
    });
  }
  if (doc.transit?.osm?.enabled !== false) {
    systems.push({
      id: OSM_SYSTEM,
      name: doc.region ?? OSM_SYSTEM,
      source: "osm",
      lines: view("osm"),
    });
  }
  return systems;
}

/** How many stations the built network has with only these modes on. */
export function stationCountFor(
  stations: readonly StationView[],
  modes: readonly TransitMode[],
): number {
  const on = new Set(modes);
  return stations.filter((s) =>
    s.state !== "excluded" && (s.modes.length === 0 ||
      s.modes.some((m) => on.has(m)))
  ).length;
}

/** `notTransit` is `not_transit` on the wire (`zReason`). */
export function reasonCode(reason: ExcludeReason): string {
  return reason.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

export function reasonOf(code: string): ExcludeReason {
  const camel = code.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  return (["duplicate", "closed", "unsafe", "notTransit"] as const).find((r) =>
    r === camel
  ) ?? "other";
}

/**
 * The stations as the author's decisions leave them: the last build's
 * stations, renamed, moved or taken out by the draft's overrides, without the
 * ones merged into another, and the ones added by hand.
 */
export function stationViews(
  data: EditorMapData | undefined,
  doc: DraftDoc,
): StationView[] {
  const overrides = doc.transit?.overrides;
  const byRef = new Map<string, StationOverride>();
  for (const o of overrides?.stations ?? []) {
    byRef.set(o.ref, { ...byRef.get(o.ref), ...o });
  }
  const merged = new Set<string>();
  for (const m of overrides?.merges ?? []) {
    for (const ref of m.refs.slice(1)) merged.add(ref);
  }
  const out: StationView[] = [];
  for (const s of data?.stations ?? []) {
    if (merged.has(s.id)) continue;
    const o = byRef.get(s.id);
    out.push({
      id: s.id,
      name: o?.rename ?? s.name,
      at: o?.move === undefined ? s.at : [o.move.lon, o.move.lat],
      modes: s.modes,
      state: o?.remove === undefined ? "included" : "excluded",
      ...(o?.remove === undefined ? {} : { reason: reasonOf(o.remove.reason) }),
    });
  }
  const known = new Set(out.map((s) => s.id));
  for (const a of overrides?.added ?? []) {
    const id = `manual:${a.id}`;
    if (known.has(id)) continue;
    const o = byRef.get(id);
    out.push({
      id,
      name: o?.rename ?? a.name,
      at: [a.lon, a.lat],
      modes: a.modes,
      state: o?.remove === undefined ? "added" : "excluded",
      ...(o?.remove === undefined ? {} : { reason: reasonOf(o.remove.reason) }),
    });
  }
  return withDuplicateIssues(out);
}

const casefold = (name: string) => name.normalize("NFKC").toLocaleLowerCase();

/** Two stations in the game with one name (`STATION_NAME_DUPLICATE`, 02 §1.6). */
function withDuplicateIssues(stations: StationView[]): StationView[] {
  const count = new Map<string, number>();
  for (const s of stations) {
    if (s.state === "excluded") continue;
    count.set(casefold(s.name), (count.get(casefold(s.name)) ?? 0) + 1);
  }
  return stations.map((s) =>
    s.state !== "excluded" && (count.get(casefold(s.name)) ?? 0) > 1
      ? {
        ...s,
        issue: {
          severity: "warning",
          text: { key: "maps.validation.stationNameDuplicate.title" },
        },
      }
      : s
  );
}

/** Metres between two points, near enough for "close by". */
function distanceM(a: Position, b: Position): number {
  const k = Math.PI / 180;
  const x = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k);
  const y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6_371_000;
}

/** Stations that may be the same as `id`: the same name, or within 150 m. */
export function duplicatesOf(
  stations: readonly StationView[],
  id: string,
): StationView[] {
  const station = stations.find((s) => s.id === id);
  if (station === undefined) return [];
  return stations.filter((s) =>
    s.id !== id && s.state !== "excluded" &&
    (casefold(s.name) === casefold(station.name) ||
      distanceM(s.at, station.at) <= 150)
  ).slice(0, 10);
}

/** The border's shapes as the panels and the layer take them. */
export function partsOfDoc(doc: DraftDoc): BorderPartView[] {
  return (doc.border?.shapes ?? []).map((s) => ({
    id: s.id,
    mode: s.mode,
    ring: s.ring,
    ...(s.name === undefined ? {} : { name: s.name }),
  }));
}

/** Exclusion zones as layer parts: cut-outs, hatched red (DS-11). */
export function exclusionParts(
  zones: readonly DraftExclusion[],
): BorderPart[] {
  return zones.map((z) => ({ id: z.id, mode: "subtract", ring: z.ring }));
}

export function borderAreaM2(parts: readonly BorderPart[]): number {
  return areaM2(borderResult(parts));
}

const none = { type: "FeatureCollection" as const, features: [] };

/**
 * The scene under the editor: the build's lines, without its border,
 * exclusions and stations, which the editor layer draws from the draft. Before
 * the first build there is nothing but the box to frame.
 */
export function editorScene(
  scene: MapScene | undefined,
  bbox: readonly [number, number, number, number],
): MapScene {
  if (scene !== undefined) {
    return {
      ...scene,
      border: none,
      exclusions: none,
      stations: none,
      pois: none,
      divisions: none,
    };
  }
  return {
    bbox,
    border: none,
    exclusions: none,
    stations: none,
    pois: none,
    divisions: none,
    transit: none,
    metro: none,
    lines: [],
    stationLines: new Map(),
    counts: {
      stations: 0,
      pois: {},
      divisions: { 1: 0, 2: 0, 3: 0, 4: 0 },
      transitLines: 0,
      metroLines: 0,
      exclusions: 0,
    },
  };
}

/** Where the editor opens before anything is drawn: most of the world. */
export const WORLD_BBOX = [-170, -58, 178, 75] as const;

// ---- The basemap ----

/** The basemap under the editor and the credits that go with it. */
export interface EditorBasemap {
  readonly basemap: BasemapSource | null;
  readonly attribution: readonly MapAttributionEntry[];
  /** The hosted provider's world map: there is no build to draw yet. */
  readonly fallback: boolean;
}

// The map restyles when its basemap changes, by identity: one object per URL.
const hosted = new Map<string, EditorBasemap>();

/**
 * Which basemap the editor draws (02 §2.2, §2.8). Once the draft has a build
 * (or the map a published version), that map's own basemap extract, with its
 * credits. Before that, the hosted provider of `basemapFallbackUrl`, so a new
 * map is a world map to find the area on and to draw the border over.
 */
export function editorBasemap(
  map:
    | {
      readonly basemap: BasemapSource | null;
      readonly attribution: readonly MapAttributionEntry[];
    }
    | undefined,
  fallbackUrl: string | undefined,
): EditorBasemap {
  if (map !== undefined) {
    return {
      basemap: map.basemap,
      attribution: map.attribution,
      fallback: false,
    };
  }
  if (fallbackUrl === undefined || fallbackUrl === "") {
    return { basemap: null, attribution: [], fallback: false };
  }
  let chosen = hosted.get(fallbackUrl);
  if (chosen === undefined) {
    chosen = {
      basemap: hostedBasemap(fallbackUrl),
      attribution: hostedCredits(fallbackUrl),
      fallback: true,
    };
    hosted.set(fallbackUrl, chosen);
  }
  return chosen;
}

// ---- Places ----

/** A place the border search found, as the server sends it. */
export interface PlaceResult {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly context?: string | undefined;
  readonly bbox: readonly [number, number, number, number];
  readonly geometry: MultiPoly;
}

/** Nominatim's address types, by the level names the editor has. */
const PLACE_LEVELS: Readonly<Record<string, string>> = {
  country: "country",
  state: "state",
  region: "state",
  province: "state",
  county: "county",
  district: "county",
  state_district: "county",
  municipality: "city",
  city: "city",
  town: "city",
  village: "city",
  hamlet: "city",
  city_district: "district",
  borough: "district",
  suburb: "district",
  quarter: "district",
  neighbourhood: "district",
};

/** A place's kind as the result list names it: "Country", "City or town", "Area". */
export function placeLevel(kind: string): MsgRef {
  return { key: `maps.editor.level.${PLACE_LEVELS[kind] ?? "other"}` };
}

// One list per answer, so the view sees new results only when there are.
const listed = new WeakMap<readonly PlaceResult[], BoundaryResult[]>();

/** The search's places as the border panel lists them. */
export function boundaryResults(
  places: readonly PlaceResult[],
): BoundaryResult[] {
  const known = listed.get(places);
  if (known !== undefined) return known;
  const made = places.map((p) => ({
    id: p.id,
    name: p.name,
    level: placeLevel(p.kind),
    ...(p.context === undefined ? {} : { context: p.context }),
    areaM2: areaM2(p.geometry),
    geometry: p.geometry,
  }));
  listed.set(places, made);
  return made;
}

/** Why the draft cannot be built yet, or `undefined` when it can be. */
export function buildBlocker(gaps: readonly DraftGap[]): MsgRef | undefined {
  // The border first: a place found for it names the region too.
  const first = gaps.includes("border") ? "border" : gaps[0];
  return first === undefined
    ? undefined
    : { key: `maps.editor.basics.needs.${first}` };
}

/**
 * The parts a place adds to (or cuts out of) the border: each polygon's
 * outline, and for an added place its holes as cut-outs (an enclave stays
 * out). Rings are open, as the draft keeps them.
 */
export function placeParts(
  place: Pick<PlaceResult, "name" | "geometry">,
  mode: BorderPartMode,
  id: (index: number) => string,
): BorderPartView[] {
  const parts: BorderPartView[] = [];
  const open = (ring: readonly (readonly [number, number])[]): Position[] => {
    const out = ring.map(([lon, lat]) => [lon, lat] as Position);
    const first = out[0];
    const last = out.at(-1);
    if (
      first !== undefined && last !== undefined && out.length > 1 &&
      first[0] === last[0] && first[1] === last[1]
    ) out.pop();
    return out;
  };
  for (const polygon of place.geometry) {
    polygon.forEach((ring, i) => {
      if (i > 0 && mode === "subtract") return;
      const points = open(ring);
      if (points.length < 3) return;
      parts.push({
        id: id(parts.length),
        mode: i === 0 ? mode : "subtract",
        ring: points,
        name: place.name,
      });
    });
  }
  return parts;
}

// ---- Builds ----

/** The build as the review panel shows it (`zMapBuild`). */
export interface BuildState {
  readonly id: string;
  readonly state: "running" | "succeeded" | "failed" | "lost";
  /** Running, but no step has started: waiting for a builder. */
  readonly queued?: boolean | undefined;
  readonly matchesDraft: boolean;
  /** The step that last started. */
  readonly step?: string | undefined;
  readonly failure?: string | undefined;
  readonly finishedAt?: Temporal.Instant | undefined;
  readonly versionId?: string | undefined;
  readonly entries: readonly ValidationEntry[];
}

export function buildViewOf(build: BuildState | undefined): BuildView {
  if (build === undefined) return { state: "none" };
  switch (build.state) {
    case "running":
      if (build.queued === true && !isBuildStep(build.step)) {
        return { state: "queued" };
      }
      return {
        state: "running",
        ...(isBuildStep(build.step) ? { step: build.step } : {}),
      };
    case "succeeded":
      return {
        state: build.matchesDraft ? "succeeded" : "stale",
        ...(build.finishedAt === undefined
          ? {}
          : { finishedAt: build.finishedAt }),
      };
    case "failed":
      return { state: "failed", failure: build.failure ?? "internal" };
    case "lost":
      return { state: "failed", failure: "internal" };
  }
}

const BUILD_STEP_NAMES = [
  "snapshot",
  "extract",
  "clip",
  "layers",
  "bundle",
  "basemap",
  "publish",
  "pack",
] as const;

/**
 * The step a running build is at: the newer of what was shown and what the
 * server says now. A build's steps only go forward; an older one (a replay
 * that has not caught up) is not shown.
 */
export function laterStep(
  shown: string | undefined,
  told: string | undefined,
): string | undefined {
  if (told === undefined) return shown;
  if (shown === undefined) return told;
  const a = (BUILD_STEP_NAMES as readonly string[]).indexOf(shown);
  const b = (BUILD_STEP_NAMES as readonly string[]).indexOf(told);
  return b >= a ? told : shown;
}

function isBuildStep(
  step: string | undefined,
): step is (typeof BUILD_STEP_NAMES)[number] {
  return (BUILD_STEP_NAMES as readonly (string | undefined)[]).includes(step);
}

/** What a draft still needs before it can be built, first gap first. */
export type DraftGap = "timeZone" | "border";

/**
 * What the draft lacks. Not the region: the server picks it from the border
 * at build time (a stored one, from older drafts, is ignored).
 */
export function draftGaps(doc: DraftDoc): DraftGap[] {
  const gaps: DraftGap[] = [];
  if (doc.primaryTimeZone === undefined) gaps.push("timeZone");
  if (doc.border === undefined) gaps.push("border");
  return gaps;
}

// ---- Step statuses ----

/**
 * The status of the steps that show the build's map (Transit, Stations): the
 * current build's state, not whether some map is drawn. A map from an older
 * build or version stays on screen after a failure, so it must not read as
 * done.
 */
export function mapStepStatus(
  build: BuildView,
  hasMap: boolean,
  issues: boolean,
): "none" | "ok" | "warning" | "error" {
  switch (build.state) {
    case "failed":
      return "error";
    case "queued":
    case "running":
    case "stale":
      return hasMap ? "warning" : "none";
    case "succeeded":
      return issues ? "warning" : "ok";
    case "none":
      return !hasMap ? "none" : issues ? "warning" : "ok";
  }
}

/** The Review step: a failed build or an error in the report is an error. */
export function reviewStepStatus(
  build: BuildView,
  entries: readonly ValidationEntry[],
): "none" | "ok" | "warning" | "error" {
  if (build.state === "failed") return "error";
  if (entries.some((e) => e.severity === "error")) return "error";
  if (build.state !== "succeeded") return "none";
  return entries.some((e) => e.severity === "warning") ? "warning" : "ok";
}
