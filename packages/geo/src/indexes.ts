// Read-only spatial indexes (05 §2.5.1).
//
// - `PointIndex`: KDBush + geokdbush for nearest and within-radius queries.
// - `SegmentIndex`: Flatbush over segment boxes for nearest line queries.
// - `PolygonIndex`: Flatbush over polygon boxes with prepared point in polygon.
//
// The trees only pick candidates, using spherical or planar math with a safety
// margin. Every decision uses the exact geodesic distance, rounded to integer
// centimetres, with ties broken by stable id (02 §4.2.1).

import Flatbush from "flatbush";
import KDBush from "kdbush";
import { around } from "geokdbush";
import {
  boxesAround,
  compareStableIds,
  geodesicDistanceM,
  type LonLat,
  quantize,
  roundToCm,
} from "./geodesic.ts";
import {
  type Coords,
  type LineHit,
  PreparedPolygon,
  segmentHitWithin,
} from "./shapes.ts";

/**
 * Spherical (R = 6371 km) and ellipsoidal distances differ by at most about
 * 0.6 %. Candidate radii are widened by 2 % plus 1 m.
 */
function sphericalRadiusKm(metres: number): number {
  return (metres * 1.02 + 1) / 1000;
}

function byDistanceThenId(
  a: { distanceCm: number; id: string },
  b: { distanceCm: number; id: string },
): number {
  return a.distanceCm - b.distanceCm || compareStableIds(a.id, b.id);
}

export type PointHit = {
  /** Position in the arrays the index was built from. */
  readonly index: number;
  readonly id: string;
  readonly distanceM: number;
  readonly distanceCm: number;
};

export class PointIndex {
  readonly size: number;
  readonly #ids: readonly string[];
  readonly #lon: ArrayLike<number>;
  readonly #lat: ArrayLike<number>;
  readonly #tree: KDBush | null;

  /** `ids`, `lon` and `lat` are parallel, positions in degrees. */
  constructor(
    ids: readonly string[],
    lon: ArrayLike<number>,
    lat: ArrayLike<number>,
  ) {
    if (ids.length !== lon.length || ids.length !== lat.length) {
      throw new RangeError("ids, lon and lat must have the same length");
    }
    this.size = ids.length;
    this.#ids = ids;
    this.#lon = lon;
    this.#lat = lat;
    if (ids.length === 0) {
      this.#tree = null;
      return;
    }
    const tree = new KDBush(ids.length);
    for (let i = 0; i < ids.length; i++) tree.add(lon[i]!, lat[i]!);
    this.#tree = tree.finish();
  }

  #hit(p: LonLat, i: number): PointHit {
    const distanceM = geodesicDistanceM(p, {
      lon: this.#lon[i]!,
      lat: this.#lat[i]!,
    });
    return {
      index: i,
      id: this.#ids[i]!,
      distanceM,
      distanceCm: roundToCm(distanceM),
    };
  }

  /** The `k` nearest points by geodesic distance, ordered by (cm, id). */
  nearest(p: LonLat, k = 1): PointHit[] {
    const tree = this.#tree;
    const count = Math.min(k, this.size);
    if (tree === null || count <= 0) return [];
    const q = quantize(p);
    const first = around(tree, q.lon, q.lat, count)
      .map((i) => this.#hit(q, i))
      .sort(byDistanceThenId);
    // Any true k-nearest point is within the k-th distance found so far.
    const bound = first[Math.min(count, first.length) - 1]!.distanceM;
    const all = around(
      tree,
      q.lon,
      q.lat,
      undefined,
      sphericalRadiusKm(bound),
    ).map((i) => this.#hit(q, i)).sort(byDistanceThenId);
    return all.slice(0, count);
  }

  /**
   * Points whose distance rounded to cm is at most `radiusM` rounded to cm,
   * ordered by (cm, id).
   */
  within(p: LonLat, radiusM: number): PointHit[] {
    const tree = this.#tree;
    if (tree === null) return [];
    const q = quantize(p);
    const maxCm = roundToCm(radiusM);
    return around(tree, q.lon, q.lat, undefined, sphericalRadiusKm(radiusM))
      .map((i) => this.#hit(q, i))
      .filter((h) => h.distanceCm <= maxCm)
      .sort(byDistanceThenId);
  }
}

export type LineInput = {
  readonly id: string;
  /** Interleaved `[lon, lat, ...]` in degrees. */
  readonly coords: Coords;
  /** A ring: the last point connects back to the first. */
  readonly closed?: boolean;
};

export type LineMatch = {
  readonly id: string;
  readonly distanceM: number;
  readonly distanceCm: number;
  /** Nearest point on the line. */
  readonly lon: number;
  readonly lat: number;
};

const NEIGHBOUR_SEED = 8;

/**
 * A geodesic bows towards the nearer pole, outside the box of its end points
 * (about θ²·tan(lat)/8 for chord angle θ). The segment boxes are padded by
 * twice that so the box search never misses the true nearest point.
 */
function sagPadDeg(x1: number, y1: number, x2: number, y2: number): number {
  const lat = Math.max(Math.abs(y1), Math.abs(y2));
  if (lat >= 89.9) return 90;
  const rad = Math.PI / 180;
  const theta = Math.hypot(
    (y2 - y1) * rad,
    (x2 - x1) * rad * Math.cos(lat * rad),
  );
  return Math.min(90, theta * theta * Math.tan(lat * rad) / 4 / rad + 1e-6);
}

export class SegmentIndex {
  readonly segmentCount: number;
  readonly #ids: readonly string[];
  readonly #owner: Uint32Array;
  readonly #seg: Float64Array;
  readonly #tree: Flatbush | null;

  constructor(lines: readonly LineInput[]) {
    let count = 0;
    for (const l of lines) {
      const n = l.coords.length >> 1;
      count += l.closed === true && n > 2 ? n : Math.max(0, n - 1);
    }
    this.segmentCount = count;
    this.#ids = lines.map((l) => l.id);
    this.#owner = new Uint32Array(count);
    this.#seg = new Float64Array(count * 4);
    if (count === 0) {
      this.#tree = null;
      return;
    }
    const tree = new Flatbush(count);
    let s = 0;
    lines.forEach((l, owner) => {
      const c = l.coords;
      const n = c.length >> 1;
      const segments = l.closed === true && n > 2 ? n : n - 1;
      for (let i = 0; i < segments; i++) {
        const j = i + 1 === n ? 0 : i + 1;
        const x1 = c[2 * i]!;
        const y1 = c[2 * i + 1]!;
        const x2 = c[2 * j]!;
        const y2 = c[2 * j + 1]!;
        this.#owner[s] = owner;
        this.#seg.set([x1, y1, x2, y2], 4 * s);
        const pad = sagPadDeg(x1, y1, x2, y2);
        tree.add(
          Math.min(x1, x2),
          Math.max(-90, Math.min(y1, y2) - pad),
          Math.max(x1, x2),
          Math.min(90, Math.max(y1, y2) + pad),
        );
        s++;
      }
    });
    tree.finish();
    this.#tree = tree;
  }

  #segmentHit(q: LonLat, s: number, bound: number): LineHit | null {
    const o = 4 * s;
    const g = this.#seg;
    return segmentHitWithin(q, g[o]!, g[o + 1]!, g[o + 2]!, g[o + 3]!, bound);
  }

  #candidates(q: LonLat, radiusM: number): number[] {
    const tree = this.#tree!;
    const found = new Set<number>();
    for (const b of boxesAround(q, radiusM)) {
      for (const s of tree.search(b.minLon, b.minLat, b.maxLon, b.maxLat)) {
        found.add(s);
      }
    }
    return [...found].sort((a, b) => a - b);
  }

  #best(q: LonLat, segments: number[], bound: number, shrink: boolean) {
    const best = new Map<number, LineHit>();
    let limit = bound;
    for (const s of segments) {
      const hit = this.#segmentHit(q, s, limit);
      if (hit === null) continue;
      const owner = this.#owner[s]!;
      const prev = best.get(owner);
      if (prev === undefined || hit.distanceM < prev.distanceM) {
        best.set(owner, hit);
      }
      if (shrink && hit.distanceM < limit) limit = hit.distanceM;
    }
    return best;
  }

  #match(owner: number, hit: LineHit): LineMatch {
    return {
      id: this.#ids[owner]!,
      distanceM: hit.distanceM,
      distanceCm: roundToCm(hit.distanceM),
      lon: hit.lon,
      lat: hit.lat,
    };
  }

  /** The nearest line by geodesic distance (cm), ties by lower id. */
  nearest(p: LonLat): LineMatch | null {
    const tree = this.#tree;
    if (tree === null) return null;
    const q = quantize(p);
    // Planar degrees only seed an upper bound. The exact search follows.
    const seed = tree.neighbors(q.lon, q.lat, NEIGHBOUR_SEED);
    let upper = Infinity;
    for (const s of seed) {
      const hit = this.#segmentHit(q, s, Infinity);
      if (hit !== null && hit.distanceM < upper) upper = hit.distanceM;
    }
    const best = this.#best(q, this.#candidates(q, upper), upper, true);
    let winner: LineMatch | null = null;
    for (const [owner, hit] of best) {
      const m = this.#match(owner, hit);
      if (winner === null || byDistanceThenId(m, winner) < 0) winner = m;
    }
    return winner;
  }

  /** Lines within `radiusM` (compared in cm), one match each, ordered by (cm, id). */
  within(p: LonLat, radiusM: number): LineMatch[] {
    if (this.#tree === null) return [];
    const q = quantize(p);
    const maxCm = roundToCm(radiusM);
    const best = this.#best(q, this.#candidates(q, radiusM), radiusM, false);
    return [...best].map(([owner, hit]) => this.#match(owner, hit))
      .filter((m) => m.distanceCm <= maxCm)
      .sort(byDistanceThenId);
  }
}

export type PolygonInput = {
  readonly id: string;
  /** A multipolygon: each polygon is an outer ring then holes (open rings). */
  readonly polygons: readonly (readonly Coords[])[];
};

export class PolygonIndex {
  readonly size: number;
  readonly #ids: readonly string[];
  readonly #parts: PreparedPolygon[] = [];
  readonly #partOwner: number[] = [];
  readonly #tree: Flatbush | null;
  readonly #inputs: readonly PolygonInput[];
  #boundaries: SegmentIndex | null = null;

  constructor(features: readonly PolygonInput[]) {
    this.size = features.length;
    this.#ids = features.map((f) => f.id);
    this.#inputs = features;
    features.forEach((f, owner) => {
      for (const rings of f.polygons) {
        this.#parts.push(new PreparedPolygon(rings));
        this.#partOwner.push(owner);
      }
    });
    if (this.#parts.length === 0) {
      this.#tree = null;
      return;
    }
    const tree = new Flatbush(this.#parts.length);
    for (const part of this.#parts) {
      tree.add(part.minLon, part.minLat, part.maxLon, part.maxLat);
    }
    tree.finish();
    this.#tree = tree;
  }

  /** Ids of the features that contain the point, ordered by stable id. */
  locate(p: LonLat): string[] {
    const tree = this.#tree;
    if (tree === null) return [];
    const q = quantize(p);
    const owners = new Set<number>();
    for (const part of tree.search(q.lon, q.lat, q.lon, q.lat)) {
      if (this.#parts[part]!.contains(q.lon, q.lat)) {
        owners.add(this.#partOwner[part]!);
      }
    }
    return [...owners].map((o) => this.#ids[o]!).sort(compareStableIds);
  }

  /** Nearest ring edge of any feature (holes included). */
  nearestBoundary(p: LonLat): LineMatch | null {
    this.#boundaries ??= new SegmentIndex(
      this.#inputs.flatMap((f) =>
        f.polygons.flatMap((rings) =>
          rings.map((coords) => ({ id: f.id, coords, closed: true }))
        )
      ),
    );
    return this.#boundaries.nearest(p);
  }

  /**
   * The feature the point is in (distance 0), else the feature with the
   * nearest boundary. Ties by lower stable id.
   */
  nearest(p: LonLat): { id: string; distanceM: number } | null {
    const inside = this.locate(p);
    if (inside.length > 0) return { id: inside[0]!, distanceM: 0 };
    const b = this.nearestBoundary(p);
    return b === null ? null : { id: b.id, distanceM: b.distanceM };
  }
}
