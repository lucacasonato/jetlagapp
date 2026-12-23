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
  LayerFeature,
  LonLatTuple,
  NearestFact,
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
    this.#segments = new SegmentIndex(lines);
    this.#names = nameMap(features);
  }

  nearest(p: LonLat): NearestFact | null {
    const hit = this.#segments.nearest(p);
    if (hit === null) return null;
    return {
      id: hit.id,
      name: this.#names.get(hit.id) ?? null,
      distanceCm: hit.distanceCm,
      at: { lon: hit.lon, lat: hit.lat },
    };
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
}

export class PreparedMap {
  readonly index: MapIndex;
  readonly #map: AnswerMap;
  readonly #lines = new Map<LayerFileKey, LineLayer>();
  readonly #areas = new Map<LayerFileKey, AreaLayer>();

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
