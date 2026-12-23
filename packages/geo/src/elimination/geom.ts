// Geodesic polygon construction for the mask and the strict view (02 §4.5):
// circles, bisector half planes, buffer capsules and the boolean operations.
// All boolean operations run in lon/lat with densified edges; the error is
// below 1 m at the chosen densities and negligible against GPS error.

import {
  difference as pcDifference,
  intersection as pcIntersection,
  union as pcUnion,
} from "polyclip-ts";
import {
  GEODESIC_MASK,
  geodesicDistanceM,
  type LonLat,
  quantize,
  quantizeDeg,
  sincosd,
  WGS84,
} from "../geodesic.ts";

export type Ring = [number, number][];
export type Poly = Ring[];
export type MultiPoly = Poly[];

/** Largest distance between a circle and its inscribed polygon. */
const SAGITTA_M = 1;
const MAX_CIRCLE_VERTICES = 2048;

/** Point at a distance (metres, may be negative) and azimuth (degrees). */
export function pointAt(p: LonLat, aziDeg: number, distM: number): LonLat {
  const r = WGS84.Direct(p.lat, p.lon, aziDeg, distM, GEODESIC_MASK.position);
  return { lon: r.lon2!, lat: r.lat2! };
}

/** Number of vertices of a circle polygon of this radius. */
export function circleVertexCount(radiusM: number, minimum = 64): number {
  const r = Math.max(radiusM, 1);
  const n = Math.ceil(Math.PI / Math.acos(Math.max(0, 1 - SAGITTA_M / r)));
  return Math.min(MAX_CIRCLE_VERTICES, Math.max(minimum, n));
}

/** A closed geodesic circle, clockwise from north. */
export function circleRing(
  c: LonLat,
  radiusM: number,
  vertices = circleVertexCount(radiusM),
): Ring {
  const q = quantize(c);
  const ring: Ring = [];
  for (let i = 0; i < vertices; i++) {
    const p = pointAt(q, 360 * i / vertices, radiusM);
    ring.push([p.lon, p.lat]);
  }
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

/** A rectangle in lon/lat, with the data needed to size constructions. */
export type Window = {
  readonly ring: Ring;
  readonly centre: LonLat;
  /** Largest distance from the centre to a corner, metres. */
  readonly radiusM: number;
};

export function windowFromBox(
  minLon: number,
  minLat: number,
  maxLon: number,
  maxLat: number,
): Window {
  const centre = { lon: (minLon + maxLon) / 2, lat: (minLat + maxLat) / 2 };
  const ring: Ring = [
    [minLon, minLat],
    [maxLon, minLat],
    [maxLon, maxLat],
    [minLon, maxLat],
    [minLon, minLat],
  ];
  const radiusM = Math.max(
    ...ring.slice(0, 4).map((v) =>
      geodesicDistanceM(centre, { lon: v[0], lat: v[1] })
    ),
  );
  return { ring, centre, radiusM };
}

// ---- Bisector half planes ----------------------------------------------

/** `d(x, far) - d(x, near)` with the unit gradient azimuth at `x`. */
function bisectorState(near: LonLat, far: LonLat, x: LonLat) {
  const q = quantize(x);
  const rn = WGS84.Inverse(
    near.lat,
    near.lon,
    q.lat,
    q.lon,
    GEODESIC_MASK.distanceAzimuth,
  );
  const rf = WGS84.Inverse(
    far.lat,
    far.lon,
    q.lat,
    q.lon,
    GEODESIC_MASK.distanceAzimuth,
  );
  const sn = sincosd(rn.azi2!);
  const sf = sincosd(rf.azi2!);
  const ge = sf.s - sn.s;
  const gn = sf.c - sn.c;
  return {
    g: rf.s12! - rn.s12!,
    grad: Math.hypot(ge, gn),
    azimuth: Math.atan2(ge, gn) * 180 / Math.PI,
  };
}

/** Move a point onto the bisector along the gradient of `d(far) - d(near)`. */
function toBisector(near: LonLat, far: LonLat, start: LonLat) {
  let x = start;
  let azimuth = 0;
  for (let i = 0; i < 12; i++) {
    const s = bisectorState(near, far, x);
    azimuth = s.azimuth;
    if (Math.abs(s.g) < 1e-4 || s.grad < 1e-12) break;
    x = pointAt(x, s.azimuth, -s.g / s.grad);
  }
  return { x, azimuth };
}

/**
 * The side of the bisector of two points that holds `near`, as a long strip
 * polygon that covers the window. The bisector is the locus of equal
 * geodesic distance, found by Newton steps from the perpendicular geodesic
 * through the midpoint, with a vertex at least every kilometre. Identical
 * points have no bisector: the caller handles them.
 */
export function halfPlaneRing(
  nearIn: LonLat,
  farIn: LonLat,
  window: Window,
): Ring {
  const near = quantize(nearIn);
  const far = quantize(farIn);
  const inv = WGS84.Inverse(
    near.lat,
    near.lon,
    far.lat,
    far.lon,
    GEODESIC_MASK.distanceAzimuth,
  );
  const mid = WGS84.Direct(
    near.lat,
    near.lon,
    inv.azi1!,
    inv.s12! / 2,
    GEODESIC_MASK.position,
  );
  const m: LonLat = { lon: mid.lon2!, lat: mid.lat2! };
  const heading = mid.azi2! + 90;
  const reach = geodesicDistanceM(m, window.centre) + window.radiusM + 2000;
  const step = Math.max(1000, reach / 300);
  const k = Math.ceil(reach / step);
  const length = 3 * reach + 5000;
  const line: Ring = [];
  const offset: Ring = [];
  for (let i = -k; i <= k; i++) {
    const start = pointAt(m, heading, i * step);
    const { x, azimuth } = toBisector(near, far, start);
    line.push([x.lon, x.lat]);
    // The gradient points to the side of `near`.
    const o = pointAt(x, azimuth, length);
    offset.push([o.lon, o.lat]);
  }
  const ring: Ring = [...line, ...offset.reverse()];
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

// ---- Buffers ------------------------------------------------------------

/**
 * Longest chord of a buffered segment. The offset curve of a geodesic is not
 * a geodesic; chords this short keep the error under about 2 m for buffers up
 * to 20 km.
 */
const MAX_CHORD_M = 5000;

/** The set within `rho` of the geodesic segment a-b, as one polygon. */
export function capsuleRing(a: LonLat, b: LonLat, rho: number): Ring {
  const qa = quantize(a);
  const qb = quantize(b);
  const inv = WGS84.Inverse(
    qa.lat,
    qa.lon,
    qb.lat,
    qb.lon,
    GEODESIC_MASK.distanceAzimuth,
  );
  const arc = Math.max(8, Math.ceil(circleVertexCount(rho) / 2));
  const parts = Math.max(1, Math.ceil(inv.s12! / MAX_CHORD_M));
  // Points along the segment with their forward azimuth.
  const spine: { p: LonLat; azi: number }[] = [];
  for (let i = 0; i <= parts; i++) {
    const r = WGS84.Direct(
      qa.lat,
      qa.lon,
      inv.azi1!,
      inv.s12! * i / parts,
      GEODESIC_MASK.position,
    );
    spine.push({ p: { lon: r.lon2!, lat: r.lat2! }, azi: r.azi2! });
  }
  const ring: Ring = [];
  const push = (p: LonLat) => ring.push([p.lon, p.lat]);
  // Left side forward, the cap around b, the right side back, the cap around a.
  for (const s of spine) push(pointAt(s.p, s.azi - 90, rho));
  const end = spine[spine.length - 1]!;
  for (let i = 1; i < arc; i++) {
    push(pointAt(end.p, end.azi - 90 + 180 * i / arc, rho));
  }
  for (let i = spine.length - 1; i >= 0; i--) {
    push(pointAt(spine[i]!.p, spine[i]!.azi + 90, rho));
  }
  const start = spine[0]!;
  for (let i = 1; i < arc; i++) {
    push(pointAt(start.p, start.azi + 90 + 180 * i / arc, rho));
  }
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

// ---- Boolean operations -------------------------------------------------

export const EMPTY: MultiPoly = [];

const asGeom = (m: MultiPoly) => m as unknown as Parameters<typeof pcUnion>[0];

export function unionAll(parts: readonly MultiPoly[]): MultiPoly {
  const nonEmpty = parts.filter((p) => p.length > 0);
  if (nonEmpty.length === 0) return [];
  if (nonEmpty.length === 1) return nonEmpty[0]!;
  const [first, ...rest] = nonEmpty;
  return pcUnion(asGeom(first!), ...rest.map(asGeom)) as MultiPoly;
}

export function intersect(a: MultiPoly, b: MultiPoly): MultiPoly {
  if (a.length === 0 || b.length === 0) return [];
  return pcIntersection(asGeom(a), asGeom(b)) as MultiPoly;
}

export function subtract(a: MultiPoly, b: MultiPoly): MultiPoly {
  if (a.length === 0) return [];
  if (b.length === 0) return a;
  return pcDifference(asGeom(a), asGeom(b)) as MultiPoly;
}

/** Round every coordinate to the engine's 1e-7° grid. */
export function quantizeMulti(m: MultiPoly): MultiPoly {
  return m.map((poly) =>
    poly.map((ring) =>
      ring.map(([x, y]): [number, number] => [quantizeDeg(x), quantizeDeg(y)])
    )
  );
}

/** Area in square metres, planar on an equirectangular projection at the polygon's latitude. */
export function areaM2(m: MultiPoly): number {
  let total = 0;
  for (const poly of m) {
    poly.forEach((ring, i) => {
      const lat0 = ring.reduce((s, v) => s + v[1], 0) /
        Math.max(1, ring.length);
      const kx = 111_319.49 * Math.cos(lat0 * Math.PI / 180);
      const ky = 110_574;
      let a = 0;
      for (let j = 0; j < ring.length - 1; j++) {
        a += ring[j]![0] * ring[j + 1]![1] - ring[j + 1]![0] * ring[j]![1];
      }
      const area = Math.abs(a) / 2 * kx * ky;
      total += i === 0 ? area : -area;
    });
  }
  return total;
}

/** Bounding box of a multipolygon, or null when empty. */
export function boxOf(
  m: MultiPoly,
): { minLon: number; minLat: number; maxLon: number; maxLat: number } | null {
  let box: ReturnType<typeof boxOf> = null;
  for (const poly of m) {
    for (const [x, y] of poly[0] ?? []) {
      box = box === null ? { minLon: x, minLat: y, maxLon: x, maxLat: y } : {
        minLon: Math.min(box.minLon, x),
        minLat: Math.min(box.minLat, y),
        maxLon: Math.max(box.maxLon, x),
        maxLat: Math.max(box.maxLat, y),
      };
    }
  }
  return box;
}
