// Distances to polylines and polygons, and point in polygon (02 §4.2.1).
//
// Point to segment: project the segment ends into an azimuthal-equidistant
// frame centred on the query point (exact geodesic distance and azimuth per
// vertex), take the planar nearest point, then refine it along the geodesic
// with Karney's algorithm. Exact to well under a millimetre for segments
// shorter than 50 km; the pipeline densifies longer ones.

import Flatbush from "flatbush";
import {
  EARTH_A,
  GEODESIC_MASK,
  type LonLat,
  quantize,
  sincosd,
  WGS84,
} from "./geodesic.ts";

/** Interleaved `[lon0, lat0, lon1, lat1, ...]` in degrees. */
export type Coords = ArrayLike<number>;

/** Nearest point found on a line, and its geodesic distance to the query. */
export type LineHit = {
  readonly distanceM: number;
  readonly lon: number;
  readonly lat: number;
};

type Projected = { x: number; y: number; d: number };

function project(p: LonLat, lon: number, lat: number): Projected {
  const r = WGS84.Inverse(
    p.lat,
    p.lon,
    lat,
    lon,
    GEODESIC_MASK.distanceAzimuth,
  );
  const sc = sincosd(r.azi1!);
  return { x: r.s12! * sc.s, y: r.s12! * sc.c, d: r.s12! };
}

/** Planar nearest point on the segment between two projected ends. */
function planarNearest(a: Projected, b: Projected) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : -(a.x * dx + a.y * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = a.x + t * dx;
  const cy = a.y + t * dy;
  return { t, dist: Math.sqrt(cx * cx + cy * cy), len: Math.sqrt(len2) };
}

const MAX_REFINE_STEPS = 24;
const REFINE_TOLERANCE_M = 1e-6;

/**
 * Walk along the geodesic from a to b to the foot of the perpendicular from
 * `p`: each step moves by `d·cos(angle)`, which is exact in the limit.
 */
function refine(
  p: LonLat,
  a: LonLat,
  b: LonLat,
  t0: number,
): LineHit | null {
  const line = WGS84.InverseLine(a.lat, a.lon, b.lat, b.lon);
  const length = line.s13;
  if (!(length > 0)) return null;
  let s = t0 * length;
  let best: LineHit | null = null;
  for (let i = 0; i < MAX_REFINE_STEPS; i++) {
    const q = line.Position(s, GEODESIC_MASK.position);
    const lon = q.lon2!;
    const lat = q.lat2!;
    const inv = WGS84.Inverse(
      lat,
      lon,
      p.lat,
      p.lon,
      GEODESIC_MASK.distanceAzimuth,
    );
    const d = inv.s12!;
    if (best === null || d < best.distanceM) best = { distanceM: d, lon, lat };
    const along = d * sincosd(inv.azi1! - q.azi2!).c;
    const next = Math.min(length, Math.max(0, s + along));
    if (Math.abs(next - s) < REFINE_TOLERANCE_M) break;
    s = next;
  }
  return best;
}

/**
 * Lower bound on the true distance for a planar distance, allowing for the
 * stretch of the azimuthal-equidistant frame away from its centre.
 */
function planarLowerBound(dist: number, segmentLen: number): number {
  const reach = (dist + segmentLen) / EARTH_A;
  return dist * (1 - reach * reach / 2 - 1e-9);
}

/** Two cm: distances closer than 1 cm can round to the same value. */
const PRUNE_SLACK_M = 0.02;

/** Nearest point on one geodesic segment. */
export function nearestOnSegment(p: LonLat, a: LonLat, b: LonLat): LineHit {
  const q = quantize(p);
  const qa = quantize(a);
  const qb = quantize(b);
  return segmentHit(
    q,
    qa,
    qb,
    project(q, qa.lon, qa.lat),
    project(
      q,
      qb.lon,
      qb.lat,
    ),
  );
}

function segmentHit(
  p: LonLat,
  a: LonLat,
  b: LonLat,
  pa: Projected,
  pb: Projected,
): LineHit {
  let best: LineHit = pa.d <= pb.d
    ? { distanceM: pa.d, lon: a.lon, lat: a.lat }
    : { distanceM: pb.d, lon: b.lon, lat: b.lat };
  const { t } = planarNearest(pa, pb);
  const hit = refine(p, a, b, t);
  if (hit !== null && hit.distanceM < best.distanceM) best = hit;
  return best;
}

export function distanceToSegmentM(p: LonLat, a: LonLat, b: LonLat): number {
  return nearestOnSegment(p, a, b).distanceM;
}

/**
 * Nearest point on a polyline (or a closed ring when `closed`). Coordinates
 * are degrees. Returns null for an empty line.
 */
export function nearestOnPolyline(
  p: LonLat,
  coords: Coords,
  closed = false,
): LineHit | null {
  const n = coords.length >> 1;
  if (n === 0) return null;
  const q = quantize(p);
  const at = (i: number): LonLat =>
    quantize({
      lon: coords[2 * i]!,
      lat: coords[2 * i + 1]!,
    });
  let prev = at(0);
  let prevProj = project(q, prev.lon, prev.lat);
  let best: LineHit = { distanceM: prevProj.d, lon: prev.lon, lat: prev.lat };
  const first = prev;
  const firstProj = prevProj;
  const segments = closed ? n : n - 1;
  for (let i = 1; i <= segments; i++) {
    const closing = i === n;
    const cur = closing ? first : at(i);
    const curProj = closing ? firstProj : project(q, cur.lon, cur.lat);
    const planar = planarNearest(prevProj, curProj);
    if (
      planarLowerBound(planar.dist, planar.len) <=
        best.distanceM + PRUNE_SLACK_M
    ) {
      const hit = segmentHit(q, prev, cur, prevProj, curProj);
      if (hit.distanceM < best.distanceM) best = hit;
    }
    prev = cur;
    prevProj = curProj;
  }
  return best;
}

export function distanceToPolylineM(
  p: LonLat,
  coords: Coords,
  closed = false,
): number {
  return nearestOnPolyline(p, coords, closed)?.distanceM ?? Infinity;
}

/**
 * One segment for the segment index. `p` must already be quantized. Returns
 * null when the segment cannot be closer than `boundM`.
 */
export function segmentHitWithin(
  p: LonLat,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  boundM: number,
): LineHit | null {
  const a = quantize({ lon: x1, lat: y1 });
  const b = quantize({ lon: x2, lat: y2 });
  const pa = project(p, a.lon, a.lat);
  const pb = project(p, b.lon, b.lat);
  const planar = planarNearest(pa, pb);
  if (planarLowerBound(planar.dist, planar.len) > boundM + PRUNE_SLACK_M) {
    return null;
  }
  return segmentHit(p, a, b, pa, pb);
}

const EDGE_INDEX_MIN = 48;

/**
 * A polygon (outer ring plus holes, open rings) prepared for repeated
 * point-in-polygon tests. Large polygons get an edge index so a test only
 * looks at edges that can cross a ray to the east. Results are identical to
 * the plain even-odd test.
 */
export class PreparedPolygon {
  readonly minLon: number;
  readonly minLat: number;
  readonly maxLon: number;
  readonly maxLat: number;
  readonly rings: readonly Coords[];
  readonly #edges: Float64Array;
  readonly #edgeCount: number;
  readonly #index: Flatbush | null;

  constructor(rings: readonly Coords[]) {
    this.rings = rings;
    let count = 0;
    for (const r of rings) count += r.length >> 1;
    const edges = new Float64Array(count * 4);
    let e = 0;
    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;
    for (const r of rings) {
      const n = r.length >> 1;
      for (let i = 0; i < n; i++) {
        const j = i + 1 === n ? 0 : i + 1;
        const x1 = r[2 * i]!;
        const y1 = r[2 * i + 1]!;
        edges[e++] = x1;
        edges[e++] = y1;
        edges[e++] = r[2 * j]!;
        edges[e++] = r[2 * j + 1]!;
        if (x1 < minLon) minLon = x1;
        if (x1 > maxLon) maxLon = x1;
        if (y1 < minLat) minLat = y1;
        if (y1 > maxLat) maxLat = y1;
      }
    }
    this.minLon = minLon;
    this.minLat = minLat;
    this.maxLon = maxLon;
    this.maxLat = maxLat;
    this.#edges = edges;
    this.#edgeCount = count;
    if (count >= EDGE_INDEX_MIN) {
      const index = new Flatbush(count);
      for (let k = 0; k < count; k++) {
        const o = 4 * k;
        index.add(
          Math.min(edges[o]!, edges[o + 2]!),
          Math.min(edges[o + 1]!, edges[o + 3]!),
          Math.max(edges[o]!, edges[o + 2]!),
          Math.max(edges[o + 1]!, edges[o + 3]!),
        );
      }
      index.finish();
      this.#index = index;
    } else {
      this.#index = null;
    }
  }

  /** Even-odd test. Points exactly on an edge are not defined either way. */
  contains(lon: number, lat: number): boolean {
    if (
      lon < this.minLon || lon > this.maxLon || lat < this.minLat ||
      lat > this.maxLat
    ) return false;
    const edges = this.#edges;
    let inside = false;
    const test = (k: number) => {
      const o = 4 * k;
      const y1 = edges[o + 1]!;
      const y2 = edges[o + 3]!;
      if ((y1 > lat) !== (y2 > lat)) {
        const x1 = edges[o]!;
        const x2 = edges[o + 2]!;
        if (lon < x1 + (lat - y1) * (x2 - x1) / (y2 - y1)) inside = !inside;
      }
    };
    if (this.#index === null) {
      for (let k = 0; k < this.#edgeCount; k++) test(k);
    } else {
      for (const k of this.#index.search(lon, lat, this.maxLon, lat)) test(k);
    }
    return inside;
  }
}
