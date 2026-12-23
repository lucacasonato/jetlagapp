// Distances from a point to the features of a layer, computed with the
// spatial indexes of `@jetlag/geo` so that the feature index and the answer
// engine measure the same way (02 §2.5, §4.2.1): exact geodesic distance,
// whole centimetres, ties to the lower id. Mirrors `LineLayer` and `AreaLayer`
// of the geo package.
import {
  compareStableIds,
  type LineInput,
  type LonLat,
  PolygonIndex,
  type PolygonInput,
  roundToCm,
  SegmentIndex,
} from "@jetlag/geo";
import type { LayerRow } from "../tools.ts";

/** Interleaved `[lon, lat, ...]`. `closed` rings drop the repeated last point. */
function flatten(
  points: readonly (readonly [number, number])[],
  dropClosing: boolean,
): Float64Array {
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

export interface Hit {
  id: string;
  distanceCm: number;
}

/** A line layer: the nearest feature. */
export class LineLayerIndex {
  readonly empty: boolean;
  readonly #segments: SegmentIndex;

  constructor(rows: readonly LayerRow[]) {
    const lines: LineInput[] = [];
    for (const f of rows) {
      if (f.geometry.type !== "MultiLineString") continue;
      for (const line of f.geometry.coordinates) {
        lines.push({ id: f.id, coords: flatten(line, false) });
      }
    }
    this.empty = lines.length === 0;
    this.#segments = new SegmentIndex(lines);
  }

  nearest(p: LonLat): Hit | null {
    const hit = this.#segments.nearest(p);
    return hit === null ? null : { id: hit.id, distanceCm: hit.distanceCm };
  }
}

/** An area layer: distance to the area, and the features near a point. */
export class AreaLayerIndex {
  readonly empty: boolean;
  readonly #polygons: PolygonIndex;
  readonly #boundaries: SegmentIndex;
  /** Rings of each feature, for the depth of a point inside it. */
  readonly #rings = new Map<string, LineInput[]>();
  readonly #own = new Map<string, SegmentIndex>();

  constructor(rows: readonly LayerRow[]) {
    const inputs: PolygonInput[] = [];
    const boundary: LineInput[] = [];
    for (const f of rows) {
      if (f.geometry.type !== "MultiPolygon") continue;
      const polygons = f.geometry.coordinates.map((rings) =>
        rings.map((r) => flatten(r, true))
      );
      inputs.push({ id: f.id, polygons });
      const own: LineInput[] = [];
      for (const rings of polygons) {
        for (const coords of rings) {
          own.push({ id: f.id, coords, closed: true });
        }
      }
      this.#rings.set(f.id, own);
      boundary.push(...own);
    }
    this.empty = inputs.length === 0;
    this.#polygons = new PolygonIndex(inputs);
    this.#boundaries = new SegmentIndex(boundary);
  }

  /** 0 inside, else the distance to the nearest ring edge. Null when the layer is empty. */
  distance(p: LonLat): Hit | null {
    const inside = this.#polygons.locate(p);
    if (inside.length > 0) return { id: inside[0]!, distanceCm: 0 };
    const hit = this.#polygons.nearestBoundary(p);
    return hit === null
      ? null
      : { id: hit.id, distanceCm: roundToCm(hit.distanceM) };
  }

  /**
   * Every feature within `radiusM` of the point, with its signed distance in
   * cm: negative inside (the distance to its own edge), positive outside.
   * Ordered by id.
   */
  near(p: LonLat, radiusM: number): Hit[] {
    const inside = new Set(this.#polygons.locate(p));
    const edges = new Map(
      this.#boundaries.within(p, radiusM).map((m) => [m.id, m.distanceCm]),
    );
    const out: Hit[] = [];
    for (const id of inside) {
      let depth = edges.get(id);
      if (depth === undefined) {
        let own = this.#own.get(id);
        if (own === undefined) {
          own = new SegmentIndex(this.#rings.get(id)!);
          this.#own.set(id, own);
        }
        depth = own.nearest(p)?.distanceCm ?? 0;
      }
      out.push({ id, distanceCm: depth === 0 ? 0 : -depth });
    }
    for (const [id, distanceCm] of edges) {
      if (!inside.has(id)) out.push({ id, distanceCm });
    }
    return out.sort((a, b) => compareStableIds(a.id, b.id));
  }
}
