// Turns exported OSM objects and optional signals into curation candidates per
// category (02 §1.9, §1.10): rating, representative point, border check,
// duplicate clusters, outside corroboration and suggestions, and the status
// that decides whether a candidate is in the game, in the review queue, or a
// suggestion.
import type { ClipArea } from "@jetlag/geo";
import {
  degToE6,
  MAX_FEATURES_PER_CATEGORY,
  packCoords,
} from "@jetlag/geo/format";
import type {
  BBoxDeg,
  CategoryConfigs,
  CurationDecision,
  OrphanedDecision,
} from "@jetlag/maps-protocol";
import { applyDecisions, detachedRefs } from "./decisions.ts";
import {
  CATEGORY_DEFS,
  type CategoryDef,
  classifyOsm,
  FEATURE_CATEGORY_KEYS,
  type FeatureCategoryKey,
  nameOf,
  primaryTag,
  resolveOptions,
} from "./categories.ts";
import {
  areaIcon,
  distanceToBorderM,
  type Geometry,
  geometryAreaHa,
  haversineM,
  lineMidpoint,
  pointInGeometry,
  type Position,
} from "./geometry.ts";
import {
  nameSimilarity,
  normalizeName,
  OVERTURE_CATEGORIES,
} from "./signals.ts";
import type {
  Candidate,
  CandidateStatus,
  Confidence,
  OsmFeature,
  SignalCode,
  Signals,
  SourceRef,
} from "./types.ts";

/** Candidates this close (m) with the same normalized name are duplicates. */
export const DUPLICATE_RADIUS_M = 200;
/** Outside-source matching radius (m) and name similarity (02 §2.2). */
export const CONFLATE_RADIUS_M = 100;
export const CONFLATE_NAME_SIMILARITY = 0.6;
/** An object this far outside the border is shown as info only (02 §1.10). */
export const OUTSIDE_INFO_M = 100;
export const OVERTURE_MIN_CONFIDENCE = 0.8;
export const OVERTURE_MIN_SOURCES = 2;
const SITELINKS_SIGNAL_MIN = 5;

/** Signals that a Wikidata class match may lift a candidate over. */
const BOOSTABLE: ReadonlySet<SignalCode> = new Set<SignalCode>([
  "name_missing",
  "below_size_threshold",
  "area_unknown",
  "peak_without_prominence",
  "airport_not_in_ourairports",
  "speed_upgraded",
  "kind_garden",
  "kind_protected_area",
  "volcano",
]);

const RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };

export type BuiltCandidate = Candidate & {
  /** Packed E6 coordinates of the way, for line categories. */
  path?: number[];
};

export interface CategoryResult {
  key: FeatureCategoryKey;
  enabled: boolean;
  options: Record<string, boolean | number>;
  /** Everything, in a stable order. */
  candidates: BuiltCandidate[];
  /** Included candidates over the per-category cap, moved to suggestions. */
  overCap: number;
}

type Work = {
  c: BuiltCandidate;
  geometry: Geometry;
  icon: Position;
  /** `iata:ZRH`, `wikidata:Q42`: ids other sources are matched by. */
  externalIds: Set<string>;
};

function upgrade(c: Confidence): Confidence {
  return c === "low" ? "medium" : "high";
}

function sourceRefOf(feature: OsmFeature): SourceRef {
  return { kind: "osm", ref: feature.ref };
}

class Grid {
  readonly #cells = new Map<string, Work[]>();
  // About 220 m of latitude, so a radius of 200 m needs the 3x3 neighbours.
  static readonly SIZE = 0.002;
  #key(x: number, y: number) {
    return `${x}:${y}`;
  }
  add(w: Work): void {
    const k = this.#key(
      Math.floor(w.icon[0] / Grid.SIZE),
      Math.floor(w.icon[1] / Grid.SIZE),
    );
    const list = this.#cells.get(k);
    if (list) list.push(w);
    else this.#cells.set(k, [w]);
  }
  /** Items within `radiusM`, using cells wide enough for radius up to ~400 m. */
  near(p: Position, radiusM: number): Work[] {
    const out: Work[] = [];
    // Longitude cells get narrower with latitude; widen the search to match.
    const lonScale = Math.max(0.2, Math.cos(p[1] * Math.PI / 180));
    const reach = Math.ceil(radiusM / 111_000 / Grid.SIZE / lonScale) + 1;
    const cx = Math.floor(p[0] / Grid.SIZE);
    const cy = Math.floor(p[1] / Grid.SIZE);
    const ry = Math.ceil(radiusM / 111_000 / Grid.SIZE) + 1;
    for (let x = cx - reach; x <= cx + reach; x++) {
      for (let y = cy - ry; y <= cy + ry; y++) {
        for (const w of this.#cells.get(this.#key(x, y)) ?? []) {
          if (haversineM(p, w.icon) <= radiusM) out.push(w);
        }
      }
    }
    return out;
  }
}

export interface BuildInput {
  features: readonly OsmFeature[];
  bbox: BBoxDeg;
  /** The drawn border and the exclusion zones; without it the border is `bbox`. */
  area?: ClipArea;
  config: CategoryConfigs | undefined;
  signals: Signals;
  /** The author's decisions (02 §1.10), applied after the rules. */
  decisions?: readonly CurationDecision[];
}

function iconOf(geometry: Geometry): Position {
  switch (geometry.type) {
    case "Point":
      return geometry.coordinates;
    case "LineString":
      return lineMidpoint(geometry.coordinates);
    default:
      return areaIcon(geometry);
  }
}

export function statusOf(
  c: Confidence,
  policy: "strict" | "balanced" | "inclusive",
  suggestReject: boolean,
): CandidateStatus | null {
  if (c === "high") return "included";
  if (c === "medium") {
    return policy === "inclusive" && !suggestReject ? "included" : "queue";
  }
  return policy === "strict" ? null : "suggestion";
}

const ORDER_STATUS: Record<CandidateStatus, number> = {
  included: 0,
  queue: 1,
  suggestion: 2,
  rejected: 3,
  outside_border: 4,
};

export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Everything of 02 §1.9/§1.10 that is decided without a human. */
export function buildCandidates(
  input: BuildInput,
): Map<FeatureCategoryKey, CategoryResult> {
  return buildCurated(input).categories;
}

/** The rules, then the author's decisions, and the decisions that matched nothing. */
export function buildCurated(
  input: BuildInput,
): {
  categories: Map<FeatureCategoryKey, CategoryResult>;
  orphans: OrphanedDecision[];
} {
  const decisions = input.decisions ?? [];
  const detached = detachedRefs(decisions);
  const results = new Map<FeatureCategoryKey, CategoryResult>();
  const features = [...input.features].sort((a, b) => compareIds(a.ref, b.ref));
  // Computed once per feature.
  const geometryInfo = new Map<
    OsmFeature,
    { icon: Position; areaHa: number | undefined }
  >();
  const info = (f: OsmFeature) => {
    let i = geometryInfo.get(f);
    if (!i) {
      i = { icon: iconOf(f.geometry), areaHa: geometryAreaHa(f.geometry) };
      geometryInfo.set(f, i);
    }
    return i;
  };

  for (const key of FEATURE_CATEGORY_KEYS) {
    const def = CATEGORY_DEFS[key];
    const config = input.config?.[key];
    const options = resolveOptions(def, config?.options);
    const enabled = config?.enabled ?? true;
    const policy = config?.reviewPolicy ?? "balanced";
    const result: CategoryResult = {
      key,
      enabled,
      options,
      candidates: [],
      overCap: 0,
    };
    results.set(key, result);
    if (!enabled) continue;

    const works: Work[] = [];
    for (const f of features) {
      if (def.shape === "line" && f.geometry.type !== "LineString") continue;
      const geo = info(f);
      const verdict = classifyOsm(def, f, {
        options,
        ...(geo.areaHa === undefined ? {} : { areaHa: geo.areaHa }),
        ...(input.signals.airports ? { airports: input.signals.airports } : {}),
      });
      if (!verdict) continue;
      works.push(workOf(def, f, verdict, geo.icon, geo.areaHa, input.signals));
    }

    // Border: outside objects do not exist, except as info within 100 m.
    const kept: Work[] = [];
    for (const w of works) {
      const outside = distanceToBorderM(
        w.icon,
        input.bbox,
        input.area,
        OUTSIDE_INFO_M,
      );
      if (outside === 0) kept.push(w);
      else if (outside <= OUTSIDE_INFO_M) {
        w.c.status = "outside_border";
        w.c.signals.push("outside_border_near");
        kept.push(w);
      }
    }

    const inside = kept.filter((w) => w.c.status !== "outside_border");
    const deduped = dedupe(
      inside,
      def.mergeDuplicates === true,
      detached.get(key) ?? new Set(),
    );
    const all = [
      ...deduped,
      ...kept.filter((w) => w.c.status === "outside_border"),
    ];

    conflate(key, all, input);
    suggest(key, all, input);

    // Statuses and the cap.
    const final: BuiltCandidate[] = [];
    for (const w of all) {
      if (w.c.status !== "outside_border") {
        const status = statusOf(w.c.confidence, policy, w.c.suggestReject);
        if (status === null) continue;
        w.c.status = status;
      }
      final.push(w.c);
    }
    result.candidates = final;
  }

  const orphans = applyDecisions(results, decisions, {
    bbox: input.bbox,
    ...(input.area === undefined ? {} : { area: input.area }),
    ruleStatus: (key, c) =>
      statusOf(
        c.confidence,
        input.config?.[key]?.reviewPolicy ?? "balanced",
        c.suggestReject,
      ) ?? "suggestion",
  });
  for (const result of results.values()) finalize(result, input);
  return { categories: results, orphans };
}

/** The per-category cap, the rule behind each included feature, and the order. */
function finalize(result: CategoryResult, input: BuildInput): void {
  const policy = input.config?.[result.key]?.reviewPolicy ?? "balanced";
  const final = result.candidates;
  const included = final.filter((c) => c.status === "included");
  if (included.length > MAX_FEATURES_PER_CATEGORY) {
    // Named first, then by id, so the cut is stable.
    included.sort((a, b) =>
      Number(b.name !== undefined) - Number(a.name !== undefined) ||
      compareIds(a.id, b.id)
    );
    for (const c of included.slice(MAX_FEATURES_PER_CATEGORY)) {
      c.status = "suggestion";
      delete c.selectedBy;
      result.overCap++;
    }
  }
  for (const c of final) {
    if (c.status !== "included" || c.selectedBy !== undefined) continue;
    c.selectedBy = {
      ruleId: c.confidence === "medium" && policy === "inclusive"
        ? `${result.key}.policy.inclusive`
        : `${result.key}.confidence.${c.confidence}`,
    };
  }
  final.sort((a, b) =>
    ORDER_STATUS[a.status] - ORDER_STATUS[b.status] ||
    compareIds(a.id, b.id)
  );
}

function workOf(
  def: CategoryDef,
  f: OsmFeature,
  verdict: NonNullable<ReturnType<typeof classifyOsm>>,
  icon: Position,
  areaHa: number | undefined,
  signals: Signals,
): Work {
  const tags = f.tags;
  const signalList: SignalCode[] = [...verdict.signals];
  let confidence = verdict.confidence;
  const externalIds = new Set<string>();
  let sitelinks: number | undefined;

  const qid = tags.wikidata;
  if (qid !== undefined && /^Q\d+$/.test(qid)) {
    externalIds.add(`wikidata:${qid}`);
    signalList.push("wikidata_link");
    const record = signals.wikidata?.get(qid);
    if (record) {
      sitelinks = record.sitelinks;
      if (record.sitelinks >= SITELINKS_SIGNAL_MIN) {
        signalList.push("wikidata_sitelinks");
      }
      if (record.categories.includes(def.key)) {
        // A class match lifts a candidate that is only held back by weak
        // evidence (no name, small size), never one with a conflict or a
        // lifecycle signal.
        const base = signalList.filter((x) => !x.startsWith("wikidata_"));
        if (
          !verdict.suggestReject && base.length > 0 &&
          base.every((x) => BOOSTABLE.has(x))
        ) confidence = upgrade(confidence);
        signalList.push("wikidata_class_match");
      }
    }
  }
  const iata = tags.iata?.trim().toUpperCase();
  if (def.key === "commercial_airport" && iata) externalIds.add(`iata:${iata}`);

  const name = nameOf(tags);
  const osmTag = primaryTag(def, tags);
  const c: BuiltCandidate = {
    id: f.ref,
    category: def.key,
    ...(name === undefined ? {} : { name }),
    lonE6: degToE6(icon[0]),
    latE6: degToE6(icon[1]),
    confidence,
    signals: dedupeSignals(signalList),
    suggestReject: verdict.suggestReject === true,
    status: "included",
    sources: [sourceRefOf(f)],
    ...(tags.opening_hours === undefined
      ? {}
      : { openingHours: tags.opening_hours }),
    ...(areaHa === undefined ? {} : { areaHa: Math.round(areaHa * 100) / 100 }),
    ...(sitelinks === undefined ? {} : { wikidataSitelinks: sitelinks }),
    ...(osmTag === undefined ? {} : { osmTag }),
  };
  if (f.geometry.type === "LineString" && def.shape === "line") {
    c.path = packCoords(
      f.geometry.coordinates.map((p) => [degToE6(p[0]), degToE6(p[1])]),
    );
  }
  return {
    c,
    geometry: f.geometry,
    icon,
    externalIds,
  };
}

function dedupeSignals(list: SignalCode[]): SignalCode[] {
  return [...new Set(list)];
}

/**
 * Duplicate clusters (02 §1.10): the same normalized name within 200 m. A
 * point inside an area of the same name absorbs the area (the node is the
 * area's icon, rule of 02 §1.9). Other duplicates keep the best member and
 * send the rest to the queue with a merge suggestion, except in categories
 * where several OSM objects are normally one place (`mergeDuplicates`).
 */
function dedupe(
  works: Work[],
  silent: boolean,
  detached: ReadonlySet<string>,
): Work[] {
  const sorted = [...works].sort((a, b) => compareIds(a.c.id, b.c.id));
  const grid = new Grid();
  for (const w of sorted) grid.add(w);

  // Union-find over same-name pairs.
  const parent = new Map<Work, Work>();
  const find = (w: Work): Work => {
    let r = w;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    parent.set(w, r);
    return r;
  };
  for (const w of sorted) parent.set(w, w);
  for (const w of sorted) {
    if (w.c.name === undefined || detached.has(w.c.id)) continue;
    const norm = normalizeName(w.c.name);
    for (const other of grid.near(w.icon, DUPLICATE_RADIUS_M)) {
      if (other === w || other.c.name === undefined) continue;
      if (detached.has(other.c.id)) continue;
      if (normalizeName(other.c.name) !== norm) continue;
      const a = find(w);
      const b = find(other);
      // The smaller id becomes the root, so clusters do not depend on order.
      if (a !== b) {
        if (compareIds(a.c.id, b.c.id) < 0) parent.set(b, a);
        else parent.set(a, b);
      }
    }
  }
  const clusters = new Map<Work, Work[]>();
  for (const w of sorted) {
    const root = find(w);
    const list = clusters.get(root);
    if (list) list.push(w);
    else clusters.set(root, [w]);
  }

  const dropped = new Set<Work>();
  for (const members of clusters.values()) {
    if (members.length < 2) continue;
    // A point inside an area absorbs it.
    for (const area of members) {
      if (dropped.has(area)) continue;
      if (
        area.geometry.type !== "Polygon" &&
        area.geometry.type !== "MultiPolygon"
      ) continue;
      const point = members.find((m) =>
        !dropped.has(m) && m.geometry.type === "Point" &&
        pointInGeometry(m.icon, area.geometry)
      );
      if (!point) continue;
      point.c.sources.push(...area.c.sources);
      for (const id of area.externalIds) point.externalIds.add(id);
      if (area.c.areaHa !== undefined && point.c.areaHa === undefined) {
        point.c.areaHa = area.c.areaHa;
      }
      // The area's rating may be better than the node's (a sized park).
      if (RANK[area.c.confidence] > RANK[point.c.confidence]) {
        point.c.confidence = area.c.confidence;
        point.c.signals = dedupeSignals(
          point.c.signals.filter((s) => !BOOSTABLE.has(s)).concat(
            area.c.signals,
          ),
        );
      }
      dropped.add(area);
    }
    const rest = members.filter((m) => !dropped.has(m));
    if (rest.length < 2) continue;
    const primary = [...rest].sort((a, b) =>
      RANK[b.c.confidence] - RANK[a.c.confidence] ||
      (b.c.areaHa ?? 0) - (a.c.areaHa ?? 0) ||
      compareIds(a.c.id, b.c.id)
    )[0]!;
    if (silent) {
      // Parts of one station or bridge: one feature, the others are sources.
      for (const m of rest) {
        if (m === primary) continue;
        primary.c.sources.push(...m.c.sources);
        for (const id of m.externalIds) primary.externalIds.add(id);
        dropped.add(m);
      }
      continue;
    }
    primary.c.signals = dedupeSignals([
      ...primary.c.signals,
      "duplicate_cluster",
    ]);
    primary.c.mergeWith = rest.filter((m) => m !== primary).map((m) => m.c.id)
      .sort(compareIds);
    for (const m of rest) {
      if (m === primary) continue;
      m.c.signals = dedupeSignals([...m.c.signals, "duplicate_cluster"]);
      m.c.mergeWith = [primary.c.id];
      if (m.c.confidence === "high") m.c.confidence = "medium";
    }
  }
  return sorted.filter((w) => !dropped.has(w));
}

/** Overture corroboration: matches add a source, they do not change the rating. */
function conflate(
  key: FeatureCategoryKey,
  works: Work[],
  input: BuildInput,
): void {
  if (!input.signals.overture) return;
  const grid = new Grid();
  for (const w of works) grid.add(w);
  for (const o of input.signals.overture) {
    if (OVERTURE_CATEGORIES[o.category] !== key) continue;
    const match = grid.near([o.lon, o.lat], CONFLATE_RADIUS_M).find((w) =>
      w.c.name !== undefined &&
      nameSimilarity(w.c.name, o.name) >= CONFLATE_NAME_SIMILARITY
    );
    if (match) {
      match.c.sources.push({ kind: "overture", ref: `overture:${o.id}` });
      match.c.signals = dedupeSignals([
        ...match.c.signals,
        "overture_corroborated",
      ]);
    }
  }
}

/** Suggestions from outside sources without an OSM match (low confidence). */
function suggest(
  key: FeatureCategoryKey,
  works: Work[],
  input: BuildInput,
): void {
  const grid = new Grid();
  for (const w of works) grid.add(w);
  const add = (
    id: string,
    name: string | undefined,
    pos: Position,
    source: SourceRef,
    signal: SignalCode,
    externalId: string | undefined,
    extra: Partial<BuiltCandidate> = {},
  ) => {
    const outside = distanceToBorderM(
      pos,
      input.bbox,
      input.area,
      OUTSIDE_INFO_M,
    );
    if (outside > OUTSIDE_INFO_M) return;
    const c: BuiltCandidate = {
      id,
      category: key,
      ...(name === undefined ? {} : { name }),
      lonE6: degToE6(pos[0]),
      latE6: degToE6(pos[1]),
      confidence: "low",
      signals: outside > 0 ? [signal, "outside_border_near"] : [signal],
      suggestReject: false,
      status: outside > 0 ? "outside_border" : "suggestion",
      sources: [source],
      ...extra,
    };
    works.push({
      c,
      geometry: { type: "Point", coordinates: pos },
      icon: pos,
      externalIds: new Set(externalId ? [externalId] : []),
    });
    grid.add(works.at(-1)!);
  };

  // Wikidata items with coordinates and no OSM object.
  for (const r of input.signals.wikidata?.values() ?? []) {
    if (
      !r.categories.includes(key) || r.lon === undefined || r.lat === undefined
    ) {
      continue;
    }
    const pos: Position = [r.lon, r.lat];
    const matched = works.some((w) => w.externalIds.has(`wikidata:${r.qid}`)) ||
      grid.near(pos, CONFLATE_RADIUS_M).some((w) =>
        w.c.name !== undefined && r.name !== undefined &&
        nameSimilarity(w.c.name, r.name) >= CONFLATE_NAME_SIMILARITY
      );
    if (matched) continue;
    add(
      `wikidata:${r.qid}`,
      r.name,
      pos,
      { kind: "wikidata", ref: `wikidata:${r.qid}` },
      "wikidata_only",
      `wikidata:${r.qid}`,
      { wikidataSitelinks: r.sitelinks },
    );
  }

  // Overture places that two or more sources agree on, no OSM object.
  for (const o of input.signals.overture ?? []) {
    if (OVERTURE_CATEGORIES[o.category] !== key) continue;
    if (
      o.confidence < OVERTURE_MIN_CONFIDENCE || o.sources < OVERTURE_MIN_SOURCES
    ) {
      continue;
    }
    const pos: Position = [o.lon, o.lat];
    const matched = grid.near(pos, CONFLATE_RADIUS_M).some((w) =>
      w.c.name !== undefined &&
      nameSimilarity(w.c.name, o.name) >= CONFLATE_NAME_SIMILARITY
    );
    if (matched) continue;
    add(
      `overture:${o.id}`,
      o.name,
      pos,
      { kind: "overture", ref: `overture:${o.id}` },
      "overture_only",
      undefined,
    );
  }

  // Airports with scheduled service in OurAirports and no OSM aerodrome.
  if (key === "commercial_airport") {
    for (const a of input.signals.airports?.all ?? []) {
      if (!a.scheduledService || a.iata === "") continue;
      if (works.some((w) => w.externalIds.has(`iata:${a.iata}`))) continue;
      add(
        `ourairports:${a.id}`,
        a.name,
        [a.lon, a.lat],
        { kind: "ourairports", ref: `ourairports:${a.id}` },
        "ourairports_only",
        `iata:${a.iata}`,
      );
    }
  }
}
