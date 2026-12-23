// A map version prepared for answers: the bundle index plus lazily built
// indexes over the line and area layers. One per `AnswerMap` object.

import { buildMapIndex, type MapIndex } from "../map-index.ts";
import {
  type LineInput,
  PolygonIndex,
  type PolygonInput,
  SegmentIndex,
} from "../indexes.ts";
import {
  compareStableIds,
  type LonLat,
  quantize,
  roundToCm,
} from "../geodesic.ts";
import type {
  AnswerMap,
  DivisionFact,
  LandmassFact,
  LayerFeature,
  LonLatTuple,
  NearestFact,
  StreetFact,
  StreetWay,
} from "./types.ts";
import type { LayerFileKey } from "../format/index.ts";

/** "A point within 0.5 m of a shared division boundary" (02 §4.2.1). */
export const BOUNDARY_TOLERANCE_M = 0.5;

function flatten(points: readonly LonLatTuple[], dropClosing: boolean) {
  let n = points.length;
  if (
    dropClosing && n > 1 && points[0]![0] === points[n - 1]![0] &&
    points[0]![1] === points[n - 1]![1]
  ) n--;
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[2 * i] = points[i]![0];
    out[2 * i + 1] = points[i]![1];
  }
  return out;
}

function nameMap(features: readonly LayerFeature[]) {
  return new Map(features.map((f) => [f.id, f.name ?? null]));
}

/** A line layer (borders, coastline, high-speed lines). */
export class LineLayer {
  readonly empty: boolean;
  readonly #lines: readonly LineInput[];
  readonly #segments: SegmentIndex;
  readonly #names: Map<string, string | null>;

  constructor(features: readonly LayerFeature[]) {
    const lines: LineInput[] = [];
    for (const f of features) {
      if (f.geometry.type !== "MultiLineString") continue;
      for (const line of f.geometry.coordinates) {
        lines.push({ id: f.id, coords: flatten(line, false) });
      }
    }
    this.empty = lines.length === 0;
    this.#lines = lines;
    this.#segments = new SegmentIndex(lines);
    this.#names = nameMap(features);
  }

  #fact(hit: {
    id: string;
    distanceCm: number;
    lon: number;
    lat: number;
  }): NearestFact {
    return {
      id: hit.id,
      name: this.#names.get(hit.id) ?? null,
      distanceCm: hit.distanceCm,
      at: { lon: hit.lon, lat: hit.lat },
    };
  }

  /**
   * Features with a line within `maxCm` of the point (compared in whole
   * centimetres), one entry each, ordered by (cm, id).
   */
  within(p: LonLat, maxCm: number): NearestFact[] {
    return this.#segments.within(p, maxCm / 100 + 0.01)
      .filter((m) => m.distanceCm <= maxCm).map((m) => this.#fact(m));
  }

  /** The nearest of the given features (ties by lower id), or null. */
  nearestAmong(p: LonLat, ids: ReadonlySet<string>): NearestFact | null {
    const index = new SegmentIndex(this.#lines.filter((l) => ids.has(l.id)));
    const hit = index.nearest(p);
    return hit === null ? null : this.#fact(hit);
  }

  nearest(p: LonLat): NearestFact | null {
    const hit = this.#segments.nearest(p);
    return hit === null ? null : this.#fact(hit);
  }
}

/** An area layer (divisions, water bodies). */
export class AreaLayer {
  readonly empty: boolean;
  readonly #polygons: PolygonIndex;
  readonly #boundaries: SegmentIndex;
  readonly #names: Map<string, string | null>;

  constructor(features: readonly LayerFeature[]) {
    const inputs: PolygonInput[] = [];
    const boundary: LineInput[] = [];
    for (const f of features) {
      if (f.geometry.type !== "MultiPolygon") continue;
      const polygons = f.geometry.coordinates.map((rings) =>
        rings.map((r) => flatten(r, true))
      );
      inputs.push({ id: f.id, polygons });
      for (const rings of polygons) {
        for (const coords of rings) {
          boundary.push({ id: f.id, coords, closed: true });
        }
      }
    }
    this.empty = inputs.length === 0;
    this.#polygons = new PolygonIndex(inputs);
    this.#boundaries = new SegmentIndex(boundary);
    this.#names = nameMap(features);
  }

  /**
   * Distance to the area: 0 inside, else to the nearest ring edge (holes
   * included). Null when the layer is empty.
   */
  distance(p: LonLat): NearestFact | null {
    const q = quantize(p);
    const inside = this.#polygons.locate(q);
    if (inside.length > 0) {
      const id = inside[0]!;
      return {
        id,
        name: this.#names.get(id) ?? null,
        distanceCm: 0,
        at: null,
      };
    }
    const hit = this.#polygons.nearestBoundary(q);
    if (hit === null) return null;
    return {
      id: hit.id,
      name: this.#names.get(hit.id) ?? null,
      distanceCm: roundToCm(hit.distanceM),
      at: { lon: hit.lon, lat: hit.lat },
    };
  }

  /**
   * The division that contains the point. A point inside, or within
   * `BOUNDARY_TOLERANCE_M` of the boundary of, more than one division belongs
   * to the one with the lowest stable id (02 §4.2.1). A point on the edge of
   * a lone division counts as inside it (point in polygon is undefined on
   * edges). Null when no division covers the point.
   */
  divisionAt(p: LonLat): DivisionFact | null {
    const q = quantize(p);
    const inside = this.#polygons.locate(q);
    const near = this.#boundaries.within(q, BOUNDARY_TOLERANCE_M);
    const candidates = [...new Set([...inside, ...near.map((m) => m.id)])]
      .sort(compareStableIds);
    let id: string;
    if (candidates.length >= 2) {
      id = candidates[0]!;
    } else if (candidates.length === 1) {
      id = candidates[0]!;
      const onEdge = near.some((m) => m.id === id && m.distanceCm === 0);
      if (!inside.includes(id) && !onEdge) return null;
    } else {
      return null;
    }
    return {
      id,
      name: this.#names.get(id) ?? null,
      tiedWith: candidates.slice(1),
    };
  }

  /**
   * The landmass the point is on. A point within `BOUNDARY_TOLERANCE_M` of
   * more than one landmass, or inside one, takes the lowest stable id; a
   * point on water snaps to the nearest landmass (ties by lower id, 02
   * §4.2.2). Null when the layer is empty.
   */
  landmassAt(p: LonLat): LandmassFact | null {
    const q = quantize(p);
    const inside = this.#polygons.locate(q);
    const near = this.#boundaries.within(q, BOUNDARY_TOLERANCE_M);
    const candidates = [...new Set([...inside, ...near.map((m) => m.id)])]
      .sort(compareStableIds);
    if (candidates.length > 0) {
      const id = candidates[0]!;
      const distanceCm = inside.includes(id)
        ? 0
        : near.find((m) => m.id === id)!.distanceCm;
      return {
        id,
        name: this.#names.get(id) ?? null,
        tiedWith: candidates.slice(1),
        distanceCm,
      };
    }
    const hit = this.#boundaries.nearest(q);
    if (hit === null) return null;
    return {
      id: hit.id,
      name: this.#names.get(hit.id) ?? null,
      tiedWith: [],
      distanceCm: hit.distanceCm,
    };
  }
}

/** Union-find over strings. */
class Groups {
  readonly #parent = new Map<string, string>();
  find(x: string): string {
    let r = x;
    for (
      let p = this.#parent.get(r);
      p !== undefined;
      p = this.#parent.get(r)
    ) {
      r = p;
    }
    return r;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.#parent.set(rb, ra);
  }
}

type Portion = {
  /** Way id for named ways; `<way id>#<n>` for portions of unnamed ways. */
  readonly key: string;
  readonly way: string;
  readonly name: string | null;
  readonly coords: LonLatTuple[];
};

const vertexKey = (p: LonLatTuple) => `${p[0]},${p[1]}`;

/**
 * The street graph (02 §4.2.2). A named street is a maximal set of connected
 * ways with the same name (ways connect at shared vertices). An unnamed
 * street is a way portion between intersections; an intersection is a vertex
 * where three or more way ends meet (a way passing through counts twice).
 * Unnamed portions that only meet each other, end to end, are one street.
 * The street id is the lowest way id (named) or the lowest `<way id>#<n>`
 * portion (unnamed).
 */
export class StreetLayer {
  readonly empty: boolean;
  readonly #segments: SegmentIndex;
  readonly #lines: readonly LineInput[];
  readonly #perStreet = new Map<string, SegmentIndex>();
  readonly #info: Map<string, { name: string | null; wayIds: string[] }>;

  constructor(ways: readonly StreetWay[]) {
    // Way ends at each vertex.
    const degree = new Map<string, number>();
    for (const w of ways) {
      const n = w.line.length;
      w.line.forEach((p, i) => {
        const k = vertexKey(p);
        degree.set(k, (degree.get(k) ?? 0) + (i === 0 || i === n - 1 ? 1 : 2));
      });
    }

    const portions: Portion[] = [];
    for (const w of ways) {
      if (w.line.length < 2) continue;
      const name = w.name ?? null;
      if (name !== null) {
        portions.push({ key: w.id, way: w.id, name, coords: [...w.line] });
        continue;
      }
      let current: LonLatTuple[] = [w.line[0]!];
      let n = 0;
      w.line.slice(1).forEach((p, i, rest) => {
        current.push(p);
        const last = i === rest.length - 1;
        if (!last && degree.get(vertexKey(p))! >= 3) {
          portions.push({
            key: `${w.id}#${n++}`,
            way: w.id,
            name,
            coords: current,
          });
          current = [p];
        }
      });
      portions.push({ key: `${w.id}#${n}`, way: w.id, name, coords: current });
    }

    // Connect portions: same name at any shared vertex; unnamed portions at
    // a vertex where exactly two way ends meet.
    const groups = new Groups();
    const at = new Map<string, Portion[]>();
    const add = (v: LonLatTuple, p: Portion) => {
      const k = vertexKey(v);
      const list = at.get(k);
      if (list === undefined) at.set(k, [p]);
      else if (!list.includes(p)) list.push(p);
    };
    for (const p of portions) {
      const vertices = p.name !== null
        ? p.coords
        : [p.coords[0]!, p.coords[p.coords.length - 1]!];
      for (const v of vertices) add(v, p);
    }
    for (const [k, here] of at) {
      for (const a of here) {
        for (const b of here) {
          if (a === b) continue;
          if (a.name !== null && a.name === b.name) groups.union(a.key, b.key);
          else if (a.name === null && b.name === null && degree.get(k) === 2) {
            groups.union(a.key, b.key);
          }
        }
      }
    }

    // Street id = lowest portion key of the group.
    const lowest = new Map<string, string>();
    for (const p of portions) {
      const root = groups.find(p.key);
      const prev = lowest.get(root);
      if (prev === undefined || compareStableIds(p.key, prev) < 0) {
        lowest.set(root, p.key);
      }
    }
    this.#info = new Map();
    const lines: LineInput[] = [];
    for (const p of portions) {
      const id = lowest.get(groups.find(p.key))!;
      const info = this.#info.get(id) ?? { name: p.name, wayIds: [] };
      if (!info.wayIds.includes(p.way)) info.wayIds.push(p.way);
      this.#info.set(id, info);
      lines.push({ id, coords: flatten(p.coords, false) });
    }
    for (const info of this.#info.values()) info.wayIds.sort(compareStableIds);
    this.empty = lines.length === 0;
    this.#lines = lines;
    this.#segments = new SegmentIndex(lines);
  }

  /**
   * The two nearest street entities, ordered by (cm, id). The second is null
   * when the layer has a single street.
   */
  nearestTwo(
    p: LonLat,
  ): { id: string; distanceM: number; distanceCm: number }[] {
    const first = this.#segments.nearest(p);
    if (first === null) return [];
    let radius = Math.max(first.distanceM * 2, 50);
    for (;;) {
      const hits = this.#segments.within(p, radius);
      if (hits.length >= 2 || radius > 4e7) return hits.slice(0, 2);
      radius *= 4;
    }
  }

  /** Distance in metres to one street entity, or null for an unknown id. */
  distanceTo(id: string, p: LonLat): number | null {
    let index = this.#perStreet.get(id);
    if (index === undefined) {
      if (!this.#info.has(id)) return null;
      index = new SegmentIndex(this.#lines.filter((l) => l.id === id));
      this.#perStreet.set(id, index);
    }
    return index.nearest(p)?.distanceM ?? null;
  }

  /** The nearest street entity (ties by lower id), or null when empty. */
  nearest(p: LonLat): StreetFact | null {
    const hit = this.#segments.nearest(p);
    if (hit === null) return null;
    const info = this.#info.get(hit.id)!;
    return {
      id: hit.id,
      name: info.name,
      distanceCm: hit.distanceCm,
      at: { lon: hit.lon, lat: hit.lat },
      wayIds: info.wayIds,
    };
  }
}

export class PreparedMap {
  readonly index: MapIndex;
  readonly #map: AnswerMap;
  readonly #lines = new Map<LayerFileKey, LineLayer>();
  readonly #areas = new Map<LayerFileKey, AreaLayer>();
  #streets: StreetLayer | undefined;

  constructor(map: AnswerMap) {
    this.#map = map;
    this.index = buildMapIndex(map.bundle);
  }

  get dem(): AnswerMap["dem"] {
    return this.#map.dem;
  }

  line(key: LayerFileKey): LineLayer {
    let layer = this.#lines.get(key);
    if (layer === undefined) {
      layer = new LineLayer(this.#map.layers[key] ?? []);
      this.#lines.set(key, layer);
    }
    return layer;
  }

  streets(): StreetLayer {
    return this.#streets ??= new StreetLayer(this.#map.streets ?? []);
  }

  area(key: LayerFileKey): AreaLayer {
    let layer = this.#areas.get(key);
    if (layer === undefined) {
      layer = new AreaLayer(this.#map.layers[key] ?? []);
      this.#areas.set(key, layer);
    }
    return layer;
  }
}

const cache = new WeakMap<AnswerMap, PreparedMap>();

/** The prepared form of a map, built once per `AnswerMap` object. */
export function prepareAnswerMap(map: AnswerMap): PreparedMap {
  let prepared = cache.get(map);
  if (prepared === undefined) {
    prepared = new PreparedMap(map);
    cache.set(map, prepared);
  }
  return prepared;
}
