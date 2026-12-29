// The area a map build clips to (02 §1.3, §1.4, §1.9): the border the author
// drew (shapes joined, cut-outs taken out) and the exclusion zones.
//
// - Stations exist inside the border and outside every exclusion zone.
// - Point features exist inside the border. Inside an exclusion zone they exist
//   only when the map says features there count (`featuresInExclusionsCount`).
// - Lines are cut to the same area, with 1 m of tolerance so that a line that
//   follows the border stays.
//
// Boolean operations run in lon/lat on the author's vertices (the border is
// authored as straight lon/lat edges, as the editor draws it), so the result
// is deterministic and has no projection in it. Distances are geodesic.
import Flatbush from "flatbush";
import * as pc from "polyclip-ts";
import { distanceToSegmentM, PreparedPolygon } from "./shapes.ts";

export type ClipPosition = readonly [number, number];
/** Closed rings (first point repeated), outer ring first, then holes. */
export type ClipPolygon = [number, number][][];

/** A drawn shape: areas are joined, cut-outs taken out of the join. */
export interface ClipShape {
  mode: "add" | "subtract";
  /** Open or closed ring, `[lon, lat]`. */
  ring: readonly ClipPosition[];
}

export interface ClipAreaInput {
  /** `[minLon, minLat, maxLon, maxLat]`: the border when nothing is drawn. */
  bbox: readonly [number, number, number, number];
  shapes?: readonly ClipShape[] | undefined;
  exclusions?:
    | readonly {
      id: string;
      ring: readonly ClipPosition[];
    }[]
    | undefined;
  /** Default true (02 §1.4). */
  featuresInExclusionsCount?: boolean | undefined;
}

/** What a station is, relative to the area. */
export type StationPlace = "in" | "outside" | "excluded";

/** Lines on the border stay (02 §1.9). */
export const LINE_TOLERANCE_M = 1;

const M_PER_DEG_LAT = 111_320;
const MIN_RING_POINTS = 3;
/** Mean Earth radius, as the bounding box area of a build uses. */
const EARTH_R_M = 6_371_008.8;

const closed = (ring: readonly ClipPosition[]): [number, number][] => {
  const out = ring.map((p): [number, number] => [p[0], p[1]]);
  const first = out[0];
  const last = out[out.length - 1];
  if (first !== undefined && (first[0] !== last![0] || first[1] !== last![1])) {
    out.push([first[0], first[1]]);
  }
  return out;
};

/** polyclip returns a MultiPolygon, or a Polygon when it is given one. */
const toMulti = (geom: pc.Geom): ClipPolygon[] => {
  const first = (geom as unknown as unknown[][])[0]?.[0] as unknown;
  if (first !== undefined && typeof (first as number[])[0] === "number") {
    return [geom as unknown as ClipPolygon];
  }
  return geom as unknown as ClipPolygon[];
};

const rectangle = (
  [minLon, minLat, maxLon, maxLat]: readonly [number, number, number, number],
): ClipPolygon => [[
  [minLon, minLat],
  [maxLon, minLat],
  [maxLon, maxLat],
  [minLon, maxLat],
  [minLon, minLat],
]];

const usable = (ring: readonly ClipPosition[]) =>
  ring.length >= MIN_RING_POINTS;

/** The polygons of the author's shapes: every added shape joined, then every cut-out taken out. */
export function borderOfShapes(shapes: readonly ClipShape[]): ClipPolygon[] {
  const add = shapes.filter((s) => s.mode === "add" && usable(s.ring));
  const cut = shapes.filter((s) => s.mode === "subtract" && usable(s.ring));
  if (add.length === 0) return [];
  const geoms = (list: readonly ClipShape[]) =>
    list.map((s) => [closed(s.ring)] as pc.Geom);
  const [first, ...rest] = geoms(add);
  let result = toMulti(rest.length === 0 ? first! : pc.union(first!, ...rest));
  if (cut.length > 0 && result.length > 0) {
    result = toMulti(pc.difference(result as pc.Geom, ...geoms(cut)));
  }
  return result;
}

/** Polygons a ring makes, with self-overlaps resolved. */
function polygonsOfRing(ring: readonly ClipPosition[]): ClipPolygon[] {
  if (!usable(ring)) return [];
  return toMulti(pc.union([closed(ring)] as pc.Geom));
}

/** Area of a ring on the sphere, square metres (Chamberlain-Duquette). */
function ringAreaM2(ring: readonly [number, number][]): number {
  let sum = 0;
  for (let i = 1; i < ring.length; i++) {
    const [l1, p1] = ring[i - 1]!;
    const [l2, p2] = ring[i]!;
    sum += (l2 - l1) * Math.PI / 180 *
      (2 + Math.sin(p1 * Math.PI / 180) + Math.sin(p2 * Math.PI / 180));
  }
  return Math.abs(sum) * EARTH_R_M * EARTH_R_M / 2;
}

/** Area of polygons with holes, square metres. */
export function polygonsAreaM2(polygons: readonly ClipPolygon[]): number {
  let total = 0;
  for (const polygon of polygons) {
    polygon.forEach((ring, i) => {
      total += (i === 0 ? 1 : -1) * ringAreaM2(ring);
    });
  }
  return Math.max(0, total);
}

/** Polygons prepared for point tests, distances and cutting lines. */
class Region {
  readonly polygons: readonly ClipPolygon[];
  readonly #parts: PreparedPolygon[];
  /** `[x0, y0, x1, y1]` per edge. */
  readonly #edges: Float64Array;
  readonly #index: Flatbush | null;

  constructor(polygons: readonly ClipPolygon[]) {
    this.polygons = polygons;
    this.#parts = polygons.map((polygon) =>
      new PreparedPolygon(
        polygon.map((ring) => ring.slice(0, -1).flat()),
      )
    );
    const edges: number[] = [];
    for (const polygon of polygons) {
      for (const ring of polygon) {
        for (let i = 1; i < ring.length; i++) {
          edges.push(
            ring[i - 1]![0],
            ring[i - 1]![1],
            ring[i]![0],
            ring[i]![1],
          );
        }
      }
    }
    this.#edges = Float64Array.from(edges);
    const n = edges.length / 4;
    if (n === 0) {
      this.#index = null;
    } else {
      const index = new Flatbush(n);
      for (let k = 0; k < n; k++) {
        const o = 4 * k;
        const e = this.#edges;
        index.add(
          Math.min(e[o]!, e[o + 2]!),
          Math.min(e[o + 1]!, e[o + 3]!),
          Math.max(e[o]!, e[o + 2]!),
          Math.max(e[o + 1]!, e[o + 3]!),
        );
      }
      index.finish();
      this.#index = index;
    }
  }

  get empty(): boolean {
    return this.#index === null;
  }

  contains(lon: number, lat: number): boolean {
    for (const part of this.#parts) if (part.contains(lon, lat)) return true;
    return false;
  }

  /** Edges that may lie within the box, as indexes. */
  #near(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): number[] {
    return this.#index === null
      ? []
      : this.#index.search(minX, minY, maxX, maxY);
  }

  /** Metres from the point to the nearest edge; Infinity beyond `capM`. */
  distanceToEdgeM(lon: number, lat: number, capM: number): number {
    if (this.#index === null) return Infinity;
    const dLat = capM / M_PER_DEG_LAT;
    const cos = Math.max(Math.cos(lat * Math.PI / 180), 1e-6);
    const dLon = Number.isFinite(capM) ? capM / (M_PER_DEG_LAT * cos) : 360;
    const ids = Number.isFinite(capM)
      ? this.#near(lon - dLon, lat - dLat, lon + dLon, lat + dLat)
      : this.#near(-180, -90, 180, 90);
    let best = Infinity;
    const e = this.#edges;
    const p = { lon, lat };
    for (const k of ids.sort((a, b) => a - b)) {
      const o = 4 * k;
      const d = distanceToSegmentM(
        p,
        { lon: e[o]!, lat: e[o + 1]! },
        { lon: e[o + 2]!, lat: e[o + 3]! },
      );
      if (d < best) best = d;
    }
    return best <= capM ? best : Infinity;
  }

  /** Inside, or within `toleranceM` of an edge. */
  containsWithin(lon: number, lat: number, toleranceM: number): boolean {
    return this.contains(lon, lat) ||
      this.distanceToEdgeM(lon, lat, toleranceM) <= toleranceM;
  }

  /** The parts of a path inside the region (or within the tolerance of it). */
  clipLine(
    points: readonly ClipPosition[],
    toleranceM: number,
  ): [number, number][][] {
    const parts: [number, number][][] = [];
    let current: [number, number][] = [];
    const flush = () => {
      if (current.length >= 2) parts.push(current);
      current = [];
    };
    const e = this.#edges;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1]!;
      const [bx, by] = points[i]!;
      const dx = bx - ax;
      const dy = by - ay;
      const ts = [0, 1];
      for (
        const k of this.#near(
          Math.min(ax, bx),
          Math.min(ay, by),
          Math.max(ax, bx),
          Math.max(ay, by),
        )
      ) {
        const o = 4 * k;
        const qx = e[o]!;
        const qy = e[o + 1]!;
        const ex = e[o + 2]! - qx;
        const ey = e[o + 3]! - qy;
        const denom = dx * ey - dy * ex;
        if (denom === 0) continue;
        const t = ((qx - ax) * ey - (qy - ay) * ex) / denom;
        const u = ((qx - ax) * dy - (qy - ay) * dx) / denom;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
      ts.sort((a, b) => a - b);
      const at = (t: number): [number, number] =>
        t === 0 ? [ax, ay] : t === 1 ? [bx, by] : [ax + t * dx, ay + t * dy];
      for (let k = 1; k < ts.length; k++) {
        const t0 = ts[k - 1]!;
        const t1 = ts[k]!;
        if (t1 - t0 < 1e-12) continue;
        const mid = at((t0 + t1) / 2);
        if (!this.containsWithin(mid[0], mid[1], toleranceM)) {
          flush();
          continue;
        }
        const start = at(t0);
        const last = current.at(-1);
        // A piece that starts where the last one ended continues it.
        if (
          last === undefined || last[0] !== start[0] || last[1] !== start[1]
        ) {
          flush();
          current.push(start);
        }
        current.push(at(t1));
      }
    }
    flush();
    return parts;
  }
}

/**
 * The border and exclusion zones of a build. Without drawn shapes the border
 * is the bounding box (maps built before the editor kept shapes).
 */
export class ClipArea {
  readonly bbox: readonly [number, number, number, number];
  /** True when the border is what the author drew, not the bounding box. */
  readonly drawn: boolean;
  /** Shapes were given but joined to nothing: the box is used, and the map has an invalid border. */
  readonly invalid: boolean;
  readonly featuresInExclusionsCount: boolean;
  /** The border, closed rings, holes for the cut-outs. */
  readonly border: readonly ClipPolygon[];
  readonly exclusions: readonly {
    id: string;
    polygons: readonly ClipPolygon[];
  }[];
  /** The border, minus the exclusion zones when features inside them do not count. */
  readonly featureArea: readonly ClipPolygon[];
  readonly #border: Region;
  readonly #exclusion: Region;
  readonly #features: Region;

  constructor(input: ClipAreaInput) {
    this.bbox = input.bbox;
    this.featuresInExclusionsCount = input.featuresInExclusionsCount ?? true;
    const drawnBorder = input.shapes && input.shapes.length > 0
      ? borderOfShapes(input.shapes)
      : [];
    this.drawn = drawnBorder.length > 0;
    this.invalid = !this.drawn && (input.shapes?.length ?? 0) > 0;
    this.border = this.drawn ? drawnBorder : [rectangle(input.bbox)];
    this.exclusions = (input.exclusions ?? [])
      .map((z) => ({ id: z.id, polygons: polygonsOfRing(z.ring) }))
      .filter((z) => z.polygons.length > 0);
    this.#border = new Region(this.border);
    const zones = this.exclusions.flatMap((z) => z.polygons);
    this.#exclusion = new Region(zones);
    if (this.featuresInExclusionsCount || zones.length === 0) {
      this.featureArea = this.border;
    } else {
      const [first, ...rest] = zones;
      const cut = rest.length === 0
        ? [first!]
        : toMulti(pc.union(first! as pc.Geom, ...rest as pc.Geom[]));
      this.featureArea = toMulti(
        pc.difference(
          this.border as unknown as pc.Geom,
          ...(cut as unknown as pc.Geom[]),
        ),
      );
    }
    this.#features = this.featureArea === this.border
      ? this.#border
      : new Region(this.featureArea);
  }

  /** Inside the border (cut-outs are outside). Points on the edge are not defined either way. */
  inBorder(lon: number, lat: number): boolean {
    return this.#border.contains(lon, lat);
  }

  inExclusion(lon: number, lat: number): boolean {
    return this.#exclusion.contains(lon, lat);
  }

  /**
   * A station is valid inside the border and outside every exclusion zone
   * (02 §1.4). A box border is not tested again: sources are cut to it.
   */
  stationPlace(lon: number, lat: number): StationPlace {
    if (this.drawn && !this.inBorder(lon, lat)) return "outside";
    return this.inExclusion(lon, lat) ? "excluded" : "in";
  }

  /** True when a point feature exists at this place (02 §1.9). */
  hasFeatureAt(lon: number, lat: number): boolean {
    return this.#features.contains(lon, lat);
  }

  /**
   * Metres from the point to the border: 0 inside, `Infinity` further than
   * `capM`. Uses the drawn border, or the box.
   */
  distanceToBorderM(lon: number, lat: number, capM = Infinity): number {
    return this.inBorder(lon, lat)
      ? 0
      : this.#border.distanceToEdgeM(lon, lat, capM);
  }

  /** Metres from the point to the nearest edge of the border, inside or outside. */
  distanceToEdgeM(lon: number, lat: number, capM = Infinity): number {
    return this.#border.distanceToEdgeM(lon, lat, capM);
  }

  /**
   * The parts of a path that exist in the game: inside the border, and outside
   * the exclusion zones when features there do not count. Lines on the edge stay.
   */
  clipLine(
    points: readonly ClipPosition[],
    toleranceM = LINE_TOLERANCE_M,
  ): [number, number][][] {
    return this.#features.clipLine(points, toleranceM);
  }

  /** Area of the border, square metres. */
  get areaM2(): number {
    return polygonsAreaM2(this.border);
  }
}
