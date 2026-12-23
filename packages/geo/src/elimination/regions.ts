// Constraint regions and the zone overlap test (02 §4.4).
//
// A `Region` is the set of places where the hider may have been when a
// constraint was answered. It is described by a signed margin `m(p)` (metres,
// positive inside) with a certified bound over any geodesic ball, plus the
// exact membership rule of the answer engine (`contains`). The station test
// asks whether the zone disk meets the region:
//
//   1. the station icon is in the region: yes;
//   2. the closed-form bound over the whole disk decides (stage 1 of 02 §4.4);
//   3. otherwise the disk is split into cells and the bound is applied to each
//      cell until one is certified inside, a member point is found, or every
//      cell is certified outside (stage 2). A cell the bound cannot decide
//      at `MIN_CELL_HALF_M` counts as overlapping: the engine never
//      eliminates a station it cannot prove is outside.
//
// Stage 2 uses geodesic distances throughout, so it needs no polygon
// clipping; polygons are only built for the mask (`polygons.ts`).

import {
  GEODESIC_MASK,
  geodesicDistanceCm,
  geodesicDistanceM,
  type LonLat,
  quantize,
  roundToCm,
  sincosd,
  WGS84,
} from "../geodesic.ts";
import type { PolygonIndex } from "../indexes.ts";
import type { MapIndex } from "../map-index.ts";

/** Margins closer than this to zero are not trusted (distances are whole cm). */
export const EPS_M = 0.01;

/** Cells smaller than this are not split further. */
export const MIN_CELL_HALF_M = 0.5;

/** Stands in for "everywhere" and "nowhere". */
const FAR_M = 1e9;

export type Eval = {
  /** Margin at the point, metres (positive inside the region). */
  readonly m: number;
  /** Bounds of the margin over the geodesic ball of radius `rho` around the point. */
  readonly lo: number;
  readonly hi: number;
};

export interface Region {
  /**
   * `hi >= 0` over a ball proves the ball meets the region (disk against
   * disk, polygon distance, buffers). False for the rest.
   */
  readonly tight: boolean;
  /** Exact membership, as the answer engine decides it. */
  contains(p: LonLat): boolean;
  eval(p: LonLat, rho: number): Eval;
}

/** Margin with an `L`-Lipschitz bound. */
function lipschitz(m: number, L: number, rho: number, slack = 0): Eval {
  return { m, lo: m - L * rho - slack, hi: m + L * rho + slack };
}

// ---- Disks -------------------------------------------------------------

/** Inside or outside the disk of a radius around a centre (radar, tentacle reach). */
export class DiskRegion implements Region {
  readonly tight = true;
  readonly #center: LonLat;
  readonly #radiusCm: number;
  readonly #inside: boolean;

  /** `radiusCm` is exact (¼ mi is 40233.6), not rounded. */
  constructor(center: LonLat, radiusCm: number, inside: boolean) {
    this.#center = center;
    this.#radiusCm = radiusCm;
    this.#inside = inside;
  }

  contains(p: LonLat): boolean {
    const d = geodesicDistanceCm(this.#center, p);
    return this.#inside ? d <= this.#radiusCm : d > this.#radiusCm;
  }

  eval(p: LonLat, rho: number): Eval {
    const d = geodesicDistanceM(this.#center, p);
    const R = this.#radiusCm / 100;
    return lipschitz(this.#inside ? R - d : d - R, 1, rho);
  }
}

/** Outside every circle, or inside every circle (cast conditions). */
export class CirclesRegion implements Region {
  readonly tight = false;
  readonly #centers: readonly LonLat[];
  readonly #radiusCm: number;
  readonly #outside: boolean;

  constructor(
    centers: readonly LonLat[],
    radiusCm: number,
    outside: boolean,
  ) {
    this.#centers = centers;
    this.#radiusCm = radiusCm;
    this.#outside = outside;
  }

  contains(p: LonLat): boolean {
    return this.#centers.every((c) => {
      const d = geodesicDistanceCm(c, p);
      return this.#outside ? d >= this.#radiusCm : d <= this.#radiusCm;
    });
  }

  eval(p: LonLat, rho: number): Eval {
    if (this.#centers.length === 0) return lipschitz(FAR_M, 1, rho);
    const R = this.#radiusCm / 100;
    let m: number;
    if (this.#outside) {
      m = Math.min(...this.#centers.map((c) => geodesicDistanceM(c, p))) - R;
    } else {
      m = R - Math.max(...this.#centers.map((c) => geodesicDistanceM(c, p)));
    }
    return lipschitz(m, 1, rho);
  }
}

// ---- Bisector ----------------------------------------------------------

/**
 * Closer to `near` than to `far` (thermometer, U-Turn). The margin is
 * `d(x, far) - d(x, near)`. Its bound over a ball uses the gradient at the
 * centre (unit vectors from the geodesic azimuths) and the Hessian bound of a
 * distance function, 0 to 1/d on a positively curved surface, so it is
 * certified and far tighter than the 2-Lipschitz bound.
 */
export class CloserToRegion implements Region {
  readonly tight = false;
  readonly #near: LonLat;
  readonly #far: LonLat;
  readonly #tieInside: boolean;
  readonly #same: boolean;

  /** `tieInside`: points equally far from both belong to the region. */
  constructor(near: LonLat, far: LonLat, tieInside: boolean) {
    this.#near = quantize(near);
    this.#far = quantize(far);
    this.#tieInside = tieInside;
    this.#same = this.#near.lon === this.#far.lon &&
      this.#near.lat === this.#far.lat;
  }

  contains(p: LonLat): boolean {
    if (this.#same) return this.#tieInside;
    const dn = geodesicDistanceCm(this.#near, p);
    const df = geodesicDistanceCm(this.#far, p);
    return this.#tieInside ? dn <= df : dn < df;
  }

  eval(p: LonLat, rho: number): Eval {
    if (this.#same) return lipschitz(this.#tieInside ? FAR_M : -FAR_M, 0, rho);
    const q = quantize(p);
    const n = this.#near;
    const f = this.#far;
    const rn = WGS84.Inverse(
      n.lat,
      n.lon,
      q.lat,
      q.lon,
      GEODESIC_MASK.distanceAzimuth,
    );
    const rf = WGS84.Inverse(
      f.lat,
      f.lon,
      q.lat,
      q.lon,
      GEODESIC_MASK.distanceAzimuth,
    );
    const dn = rn.s12!;
    const df = rf.s12!;
    const m = df - dn;
    const dnMin = dn - rho;
    const dfMin = df - rho;
    if (dnMin <= 1 || dfMin <= 1) return lipschitz(m, 2, rho);
    const sn = sincosd(rn.azi2!);
    const sf = sincosd(rf.azi2!);
    const grad = Math.hypot(sf.s - sn.s, sf.c - sn.c);
    // The factor and the slack cover the ellipsoid and rounding.
    const hi = m + grad * rho + 0.55 * rho * rho / dfMin + 0.01;
    const lo = m - grad * rho - 0.55 * rho * rho / dnMin - 0.01;
    return { m, lo, hi };
  }
}

// ---- Polygons ----------------------------------------------------------

/** Signed distance to a polygon set in metres: positive inside, negative outside. */
export function signedDistanceM(index: PolygonIndex, p: LonLat): number {
  const inside = index.locate(p).length > 0;
  const hit = index.nearestBoundary(p);
  const d = hit === null ? Infinity : hit.distanceM;
  return inside ? d : -d;
}

/**
 * Inside a polygon set, or outside it. The margin is the signed distance to
 * the set's boundary. `tight` holds for one polygon feature.
 */
export class PolygonRegion implements Region {
  readonly tight: boolean;
  readonly #index: PolygonIndex;
  readonly #inside: boolean;
  readonly #contains: (p: LonLat) => boolean;
  readonly #slack: number;

  constructor(
    index: PolygonIndex,
    inside: boolean,
    contains: (p: LonLat) => boolean,
    options: { tight: boolean; slackM: number },
  ) {
    this.#index = index;
    this.#inside = inside;
    this.#contains = contains;
    this.tight = options.tight;
    this.#slack = options.slackM;
  }

  contains(p: LonLat): boolean {
    return this.#contains(p);
  }

  eval(p: LonLat, rho: number): Eval {
    const s = signedDistanceM(this.#index, p);
    return lipschitz(this.#inside ? s : -s, 1, rho, this.#slack);
  }
}

// ---- Nearest-feature cells ---------------------------------------------

export type NearestHit = {
  readonly id: string;
  readonly distanceM: number;
  readonly distanceCm: number;
};

/** A set of features with a nearest query (point categories, streets, landmasses, lines). */
export interface NearestSource {
  /** The two nearest members, ordered by (cm, id). */
  nearestTwo(p: LonLat): readonly NearestHit[];
  /** Geodesic distance in metres to one member. */
  distanceTo(id: string, p: LonLat): number;
}

/** A source over a short list of members with their own distance functions. */
export class MembersSource implements NearestSource {
  readonly #members: readonly {
    readonly id: string;
    distanceM(p: LonLat): number;
  }[];

  constructor(
    members: readonly { readonly id: string; distanceM(p: LonLat): number }[],
  ) {
    this.#members = members;
  }

  nearestTwo(p: LonLat): readonly NearestHit[] {
    return this.#members
      .map((m) => {
        const distanceM = m.distanceM(p);
        return { id: m.id, distanceM, distanceCm: roundToCm(distanceM) };
      })
      .sort((a, b) =>
        a.distanceCm - b.distanceCm || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
      )
      .slice(0, 2);
  }

  distanceTo(id: string, p: LonLat): number {
    const m = this.#members.find((x) => x.id === id);
    return m === undefined ? Infinity : m.distanceM(p);
  }
}

/**
 * The cell of one member among a set (Voronoi), or its complement. The margin
 * is `d(x, nearest other) - d(x, member)`, which is 2-Lipschitz (02 §4.4:
 * "outside iff dist(c,P*) - dist(c, nearest other) > 2r").
 */
export class CellRegion implements Region {
  readonly tight = false;
  readonly #source: NearestSource;
  readonly #target: string;
  readonly #inside: boolean;

  constructor(source: NearestSource, target: string, inside: boolean) {
    this.#source = source;
    this.#target = target;
    this.#inside = inside;
  }

  contains(p: LonLat): boolean {
    const first = this.#source.nearestTwo(p)[0];
    if (first === undefined) return false;
    return (first.id === this.#target) === this.#inside;
  }

  eval(p: LonLat, rho: number): Eval {
    const two = this.#source.nearestTwo(p);
    const first = two[0];
    if (first === undefined) return lipschitz(-FAR_M, 0, rho);
    const dT = this.#source.distanceTo(this.#target, p);
    const dO = first.id === this.#target
      ? (two[1]?.distanceM ?? Infinity)
      : first.distanceM;
    const cell = dO - dT;
    return lipschitz(this.#inside ? cell : -cell, 2, rho);
  }
}

// ---- Distance to a layer -----------------------------------------------

/**
 * `f(x) <= dA` (closer) or `f(x) > dA` (further) for a 1-Lipschitz distance
 * function `f` returning whole centimetres.
 */
export class DistanceRegion implements Region {
  readonly tight: boolean;
  readonly #f: (p: LonLat) => number;
  readonly #dACm: number;
  readonly #closer: boolean;

  constructor(f: (p: LonLat) => number, dACm: number, closer: boolean) {
    this.#f = f;
    this.#dACm = dACm;
    this.#closer = closer;
    // The closest point of a ball to the layer is at `f(p) - rho`: exact.
    this.tight = closer;
  }

  contains(p: LonLat): boolean {
    const d = this.#f(p);
    return this.#closer ? d <= this.#dACm : d > this.#dACm;
  }

  eval(p: LonLat, rho: number): Eval {
    const d = this.#f(p);
    const m = this.#closer ? (this.#dACm - d) / 100 : (d - this.#dACm) / 100;
    return lipschitz(m, 1, rho, EPS_M);
  }
}

// ---- Combinators -------------------------------------------------------

/** A region that is everywhere or nowhere. */
export class ConstRegion implements Region {
  readonly tight = false;
  readonly #all: boolean;
  constructor(all: boolean) {
    this.#all = all;
  }
  contains(): boolean {
    return this.#all;
  }
  eval(_p: LonLat, rho: number): Eval {
    return lipschitz(this.#all ? FAR_M : -FAR_M, 0, rho);
  }
}

/** All regions at once. The bound of a minimum is the minimum of the bounds. */
export class IntersectionRegion implements Region {
  readonly tight = false;
  readonly #regions: readonly Region[];
  constructor(regions: readonly Region[]) {
    this.#regions = regions;
  }
  contains(p: LonLat): boolean {
    return this.#regions.every((r) => r.contains(p));
  }
  eval(p: LonLat, rho: number): Eval {
    let m = Infinity;
    let lo = Infinity;
    let hi = Infinity;
    for (const r of this.#regions) {
      const e = r.eval(p, rho);
      if (e.m < m) m = e.m;
      if (e.lo < lo) lo = e.lo;
      if (e.hi < hi) hi = e.hi;
    }
    return { m, lo, hi };
  }
}

// ---- Zone clipping -----------------------------------------------------

/**
 * The playable area: inside the border and outside the exclusion zones
 * (02 open question 2, default on).
 */
export class Clip {
  readonly #index: MapIndex;

  constructor(index: MapIndex) {
    this.#index = index;
  }

  playable(p: LonLat): boolean {
    return this.#index.border.locate(p).length > 0 &&
      this.#index.exclusions.locate(p).length === 0;
  }

  /** No playable point within `rho` of `p`. */
  cellOutside(p: LonLat, rho: number): boolean {
    const { border, exclusions } = this.#index;
    if (border.locate(p).length === 0) {
      const d = border.nearestBoundary(p)?.distanceM ?? Infinity;
      if (d > rho) return true;
    }
    if (exclusions.locate(p).length > 0) {
      const d = exclusions.nearestBoundary(p)?.distanceM ?? Infinity;
      if (d > rho) return true;
    }
    return false;
  }

  /** Every point within `rho` of `p` is playable. */
  fullyPlayable(p: LonLat, rho: number): boolean {
    const { border, exclusions } = this.#index;
    if (border.locate(p).length === 0) return false;
    if ((border.nearestBoundary(p)?.distanceM ?? Infinity) <= rho) {
      return false;
    }
    if (exclusions.locate(p).length > 0) return false;
    return (exclusions.nearestBoundary(p)?.distanceM ?? Infinity) > rho;
  }
}

// ---- Zone overlap ------------------------------------------------------

type Cell = { e: number; n: number; h: number };

/** Geodesic point at east/north offsets in metres in the frame of `c`. */
function offset(c: LonLat, e: number, n: number): { p: LonLat; d: number } {
  const d = Math.hypot(e, n);
  if (d === 0) return { p: c, d: 0 };
  const r = WGS84.Direct(
    c.lat,
    c.lon,
    Math.atan2(e, n) * 180 / Math.PI,
    d,
    GEODESIC_MASK.position,
  );
  return { p: { lon: r.lon2!, lat: r.lat2! }, d };
}

/**
 * Does the zone disk of radius `r` metres around `c` meet the region? False
 * only when every part of the disk is certified outside the region (or, with
 * `clip`, outside the playable area).
 */
export function zoneOverlaps(
  region: Region,
  c: LonLat,
  r: number,
  clip: Clip | null,
  /** Whether the whole zone is playable. Called at most once, and lazily. */
  fullyPlayable: () => boolean = () =>
    clip === null || clip.fullyPlayable(c, r),
): boolean {
  if (region.contains(c) && (clip === null || clip.playable(c))) return true;
  const root = region.eval(c, r);
  if (root.hi < -EPS_M) return false;
  if (
    (root.lo >= 0 || (region.tight && root.hi >= 0)) &&
    (clip === null || fullyPlayable())
  ) return true;

  const stack: Cell[] = [{ e: 0, n: 0, h: r }];
  while (stack.length > 0) {
    const cell = stack.pop()!;
    // Skip cells that do not reach the disk (planar in the frame of `c`,
    // where the radial distance is exact).
    const dx = Math.max(0, Math.abs(cell.e) - cell.h);
    const dy = Math.max(0, Math.abs(cell.n) - cell.h);
    if (dx * dx + dy * dy > r * r) continue;
    const { p, d } = offset(c, cell.e, cell.n);
    // Geodesic radius that covers the square: half diagonal, with margin
    // for the frame's distortion.
    const rho = cell.h * Math.SQRT2 * 1.002 + 0.05;
    if (clip !== null && clip.cellOutside(p, rho)) continue;
    const e = region.eval(p, rho);
    if (e.hi < -EPS_M) continue;
    if (d <= r && region.contains(p) && (clip === null || clip.playable(p))) {
      return true;
    }
    if (e.lo >= 0 && (clip === null || clip.fullyPlayable(p, rho))) {
      return true;
    }
    if (cell.h <= MIN_CELL_HALF_M) return true;
    const h = cell.h / 2;
    stack.push(
      { e: cell.e - h, n: cell.n - h, h },
      { e: cell.e + h, n: cell.n - h, h },
      { e: cell.e - h, n: cell.n + h, h },
      { e: cell.e + h, n: cell.n + h, h },
    );
  }
  return false;
}
