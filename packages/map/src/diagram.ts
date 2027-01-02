// Question geometry as the rulebook diagrams draw it (04 §2.2.7 O2, 02 §4.5,
// §4.8): regions of the game area, each with the outcome that puts the hider
// in it, plus the radius or bisector line, the seekers' ask points and the
// features a question used. This is display geometry: circles and half-planes
// are built on a local flat plane around the question and clipped to the game
// border, which is good to well under a pixel at the sizes a question has.
// Authoritative answers come from `@jetlag/geo`; its regions can be passed to
// the overlay in this shape as they are.
//
// Nothing here holds the hider's position. A hider's own dot is a separate,
// `HiderPrivate` input of the overlay (D6).

import { geodesicDistanceM } from "@jetlag/geo";
import * as clip from "polyclip-ts";
import { boundsAround, circlePolygon } from "./geometry.ts";
import type { Position } from "./scene.ts";

type Pair = [number, number];
/** Polygons of rings (outer first, then holes), in degrees, closed. */
export type MultiPoly = Pair[][][];

export type QuestionVariant =
  | "radar"
  | "thermometer"
  | "voronoi"
  | "measuring"
  | "tentacle"
  | "divisionMatch";

export const QUESTION_CATEGORIES = [
  "matching",
  "measuring",
  "radar",
  "thermometer",
  "photo",
  "tentacle",
] as const;
export type QuestionCategory = (typeof QUESTION_CATEGORIES)[number];

/** The fills of the diagram palette (`map.diagram.*`). */
export const DIAGRAM_OUTCOMES = [
  "yes",
  "no",
  "hotter",
  "colder",
  "tentacleHit",
  "tentacleOther",
] as const;
export type DiagramOutcome = (typeof DIAGRAM_OUTCOMES)[number];

export interface DiagramRegion {
  readonly id: string;
  readonly outcome: DiagramOutcome;
  /** The side the answer is on. Only these show in a result (seekers). */
  readonly answered: boolean;
  readonly polygons: MultiPoly;
  /** Where the region's label goes: inside it, away from its edges. */
  readonly labelAt: Position;
}

export type DiagramLineKind = "radius" | "bisector" | "buffer";

export interface DiagramLine {
  readonly id: string;
  readonly kind: DiagramLineKind;
  readonly lines: readonly (readonly Position[])[];
}

export type DiagramPointKind = "ask" | "askEnd" | "feature";

export interface DiagramPoint {
  readonly id: string;
  readonly kind: DiagramPointKind;
  readonly at: Position;
  /** A feature's name, user text from the map. */
  readonly name?: string | undefined;
}

export interface QuestionGeometry {
  readonly id: string;
  readonly variant: QuestionVariant;
  readonly category: QuestionCategory;
  readonly regions: readonly DiagramRegion[];
  readonly lines: readonly DiagramLine[];
  readonly points: readonly DiagramPoint[];
  /** `[west, south, east, north]` that frames the question. */
  readonly focus: readonly [number, number, number, number];
}

/** A feature a question uses: a station, a place, a tentacle option. */
export interface DiagramSite {
  readonly id: string;
  readonly name: string;
  readonly at: Position;
}

// ---- A flat plane around a point -----------------------------------------

class Plane {
  readonly #lon: number;
  readonly #lat: number;
  readonly #k: number;

  constructor(origin: Position) {
    this.#lon = origin[0];
    this.#lat = origin[1];
    this.#k = Math.cos(origin[1] * Math.PI / 180);
  }

  to(p: Position): Pair {
    return [(p[0] - this.#lon) * this.#k, p[1] - this.#lat];
  }

  from(p: Pair): Pair {
    return [p[0] / this.#k + this.#lon, p[1] + this.#lat];
  }
}

function boxOf(multi: MultiPoly): [number, number, number, number] {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const polygon of multi) {
    for (const [x, y] of polygon[0] ?? []) {
      w = Math.min(w, x);
      e = Math.max(e, x);
      s = Math.min(s, y);
      n = Math.max(n, y);
    }
  }
  return [w, s, e, n];
}

/** The half of the plane closer to `a` than to `b`, as a polygon that covers `frame`. */
function closerTo(a: Position, b: Position, frame: MultiPoly): MultiPoly {
  const plane = new Plane([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  const pa = plane.to(a);
  const pb = plane.to(b);
  const [w, s, e, n] = boxOf(frame);
  const reach = 4 * Math.max(e - w, n - s, 0.01);
  const dx = pb[0] - pa[0];
  const dy = pb[1] - pa[1];
  const length = Math.hypot(dx, dy);
  // The boundary passes through the plane's origin (the midpoint) and runs
  // along `along`; the half that holds `a` is on the side of `-normal`.
  const nx = dx / length;
  const ny = dy / length;
  const ax = -ny;
  const ay = nx;
  const corners: Pair[] = [
    [ax * reach, ay * reach],
    [ax * reach - nx * reach, ay * reach - ny * reach],
    [-ax * reach - nx * reach, -ay * reach - ny * reach],
    [-ax * reach, -ay * reach],
  ];
  const ring = corners.map((c) => plane.from(c));
  ring.push(ring[0]!);
  return [[ring]];
}

const toMulti = (geom: clip.Geom): MultiPoly => {
  // polyclip returns a MultiPolygon, or a Polygon when it is given one.
  const first = geom[0]?.[0];
  if (first !== undefined && typeof first[0] === "number") {
    return [geom as unknown as Pair[][]];
  }
  return geom as unknown as MultiPoly;
};

/** The part of `a` inside `b`. */
export const intersect = (a: MultiPoly, b: MultiPoly): MultiPoly =>
  a.length === 0 || b.length === 0
    ? []
    : toMulti(clip.intersection(a as clip.Geom, b as clip.Geom));

/** `a` without `b`. */
export const subtract = (a: MultiPoly, b: MultiPoly): MultiPoly =>
  a.length === 0 ? [] : b.length === 0 ? a : toMulti(
    clip.difference(a as clip.Geom, b as clip.Geom),
  );

/** All of `parts` as one shape, so no two parts overlap. */
export const union = (parts: readonly MultiPoly[]): MultiPoly => {
  const [first, ...rest] = parts.filter((p) => p.length > 0);
  if (first === undefined) return [];
  return rest.length === 0 ? first : toMulti(
    clip.union(first as clip.Geom, ...rest.map((r) => r as clip.Geom)),
  );
};

function circleMulti(center: Position, radiusM: number): MultiPoly {
  return [
    circlePolygon(center, radiusM, 96).coordinates.map((r) =>
      r.map((p): Pair => [p[0], p[1]])
    ),
  ];
}

// ---- Label points and line clipping --------------------------------------

function ringArea(ring: readonly Pair[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1];
  }
  return sum / 2;
}

function inRing(x: number, y: number, ring: readonly Pair[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function inMulti(x: number, y: number, multi: MultiPoly): boolean {
  return multi.some((polygon) => {
    const [outer, ...holes] = polygon;
    return outer !== undefined && inRing(x, y, outer) &&
      !holes.some((h) => inRing(x, y, h));
  });
}

function edgeDistance(
  x: number,
  y: number,
  polygon: readonly (readonly Pair[])[],
  k: number,
): number {
  let best = Infinity;
  for (const ring of polygon) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[i + 1]!;
      const abx = (bx - ax) * k;
      const aby = by - ay;
      const apx = (x - ax) * k;
      const apy = y - ay;
      const t = Math.max(
        0,
        Math.min(1, (apx * abx + apy * aby) / (abx * abx + aby * aby || 1)),
      );
      best = Math.min(best, Math.hypot(apx - t * abx, apy - t * aby));
    }
  }
  return best;
}

/**
 * A point inside the biggest polygon, as far from its edges and from the
 * `avoid` points as a coarse grid finds: the centre of the widest part, where
 * a label fits without sitting on a marker.
 */
export function labelPoint(
  multi: MultiPoly,
  avoid: readonly Position[] = [],
): Position {
  let biggest: Pair[][] | undefined;
  let area = -1;
  for (const polygon of multi) {
    const a = Math.abs(ringArea(polygon[0] ?? []));
    if (a > area) {
      area = a;
      biggest = polygon;
    }
  }
  if (biggest === undefined) return [0, 0];
  const [w, s, e, n] = boxOf([biggest]);
  const k = Math.cos((s + n) / 2 * Math.PI / 180);
  let best: Position = [(w + e) / 2, (s + n) / 2];
  let bestDistance = -1;
  const steps = 28;
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const x = w + (e - w) * (i + 0.5) / (steps + 1);
      const y = s + (n - s) * (j + 0.5) / (steps + 1);
      if (!inMulti(x, y, [biggest])) continue;
      let d = edgeDistance(x, y, biggest, k);
      for (const [ax, ay] of avoid) {
        d = Math.min(d, Math.hypot((x - ax) * k, y - ay));
      }
      if (d > bestDistance) {
        bestDistance = d;
        best = [x, y];
      }
    }
  }
  return best;
}

/** The parts of the straight line `a`-`b` that are inside `multi`. */
function clipLine(a: Position, b: Position, multi: MultiPoly): Position[][] {
  const ts = [0, 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const polygon of multi) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [px, py] = ring[i]!;
        const [qx, qy] = ring[i + 1]!;
        const ex = qx - px;
        const ey = qy - py;
        const denominator = dx * ey - dy * ex;
        if (denominator === 0) continue;
        const t = ((px - a[0]) * ey - (py - a[1]) * ex) / denominator;
        const u = ((px - a[0]) * dy - (py - a[1]) * dx) / denominator;
        if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
      }
    }
  }
  ts.sort((x, y) => x - y);
  const out: Position[][] = [];
  for (let i = 0; i < ts.length - 1; i++) {
    const mid = (ts[i]! + ts[i + 1]!) / 2;
    if (!inMulti(a[0] + dx * mid, a[1] + dy * mid, multi)) continue;
    const from: Position = [a[0] + dx * ts[i]!, a[1] + dy * ts[i]!];
    const to: Position = [a[0] + dx * ts[i + 1]!, a[1] + dy * ts[i + 1]!];
    const last = out.at(-1);
    const end = last?.at(-1);
    if (last !== undefined && end?.[0] === from[0] && end[1] === from[1]) {
      last.push(to);
    } else out.push([from, to]);
  }
  return out;
}

/** A region. Its label point is set by `finish`, once the question's frame is known. */
function make(
  id: string,
  outcome: DiagramOutcome,
  answered: boolean,
  polygons: MultiPoly,
): DiagramRegion {
  return { id, outcome, answered, polygons, labelAt: [0, 0] };
}

/**
 * Puts each region's label inside the part of it that the question's frame
 * shows, away from the edges and from the markers, so a label is on screen
 * even when the region is the whole game area minus a circle.
 */
function finish(
  geometry: QuestionGeometry,
  border: MultiPoly,
): QuestionGeometry {
  // The frame stops at the border: a crop of the game area, not of what lies
  // outside it.
  const [bw, bs, be, bn] = boxOf(border);
  const [fw, fs, fe, fn] = geometry.focus;
  const focus: QuestionGeometry["focus"] = [
    Math.max(fw, bw),
    Math.max(fs, bs),
    Math.min(fe, be),
    Math.min(fn, bn),
  ];
  geometry = { ...geometry, focus };
  const [w, s, e, n] = geometry.focus;
  const frame: MultiPoly = [[[[w, s], [e, s], [e, n], [w, n], [w, s]]]];
  const avoid = geometry.points.map((p) => p.at);
  return {
    ...geometry,
    regions: geometry.regions.map((r) => {
      const shown = intersect(r.polygons, frame);
      return {
        ...r,
        labelAt: labelPoint(shown.length > 0 ? shown : r.polygons, avoid),
      };
    }),
  };
}

/** A frame around some positions, with room to breathe. */
function frameOf(
  positions: readonly Position[],
  extraM = 0,
): readonly [number, number, number, number] {
  const lons = positions.map((p) => p[0]);
  const lats = positions.map((p) => p[1]);
  const w = Math.min(...lons);
  const e = Math.max(...lons);
  const s = Math.min(...lats);
  const n = Math.max(...lats);
  const centre: Position = [(w + e) / 2, (s + n) / 2];
  const [, , extraE, extraN] = boundsAround(centre, extraM);
  const dLon = extraE - centre[0];
  const dLat = extraN - centre[1];
  const padLon = Math.max((e - w) * 0.3, 0.0004) + dLon;
  const padLat = Math.max((n - s) * 0.3, 0.0004) + dLat;
  return [w - padLon, s - padLat, e + padLon, n + padLat];
}

// ---- The six diagrams -----------------------------------------------------

interface Common {
  readonly id: string;
  /** The game border (outer rings and holes), in degrees. */
  readonly border: MultiPoly;
}

/** Radar: a circle around the seekers. Hit is inside it. */
export function radarGeometry(
  input: Common & {
    readonly anchor: Position;
    readonly radiusM: number;
    readonly answer: "yes" | "no";
  },
): QuestionGeometry {
  const disc = circleMulti(input.anchor, input.radiusM);
  return finish({
    id: input.id,
    variant: "radar",
    category: "radar",
    regions: [
      make(
        `${input.id}:yes`,
        "yes",
        input.answer === "yes",
        intersect(input.border, disc),
      ),
      make(
        `${input.id}:no`,
        "no",
        input.answer === "no",
        subtract(input.border, disc),
      ),
    ],
    lines: [{
      id: `${input.id}:radius`,
      kind: "radius",
      lines: disc[0]!.map((ring) => ring.map((p): Position => p)),
    }],
    points: [{ id: `${input.id}:ask`, kind: "ask", at: input.anchor }],
    focus: frameOf([input.anchor], input.radiusM * 1.15),
  }, input.border);
}

/** Thermometer: the bisector of start and end. Hotter is the end's side. */
export function thermometerGeometry(
  input: Common & {
    readonly start: Position;
    readonly end: Position;
    readonly answer: "hotter" | "colder";
  },
): QuestionGeometry {
  const { start, end, border } = input;
  const hotter = intersect(border, closerTo(end, start, border));
  const colder = intersect(border, closerTo(start, end, border));
  // The bisector runs through the midpoint at a right angle to start-end.
  const mid: Position = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const plane = new Plane(mid);
  const [sx, sy] = plane.to(start);
  const [ex, ey] = plane.to(end);
  const length = Math.hypot(ex - sx, ey - sy);
  const [w, s, e, n] = boxOf(border);
  const reach = 4 * Math.max(e - w, n - s);
  const ax = -(ey - sy) / length * reach;
  const ay = (ex - sx) / length * reach;
  const a = plane.from([ax, ay]);
  const b = plane.from([-ax, -ay]);
  return finish({
    id: input.id,
    variant: "thermometer",
    category: "thermometer",
    regions: [
      make(`${input.id}:hotter`, "hotter", input.answer === "hotter", hotter),
      make(`${input.id}:colder`, "colder", input.answer === "colder", colder),
    ],
    lines: [{
      id: `${input.id}:bisector`,
      kind: "bisector",
      lines: clipLine(a, b, border),
    }],
    points: [
      { id: `${input.id}:start`, kind: "ask", at: start },
      { id: `${input.id}:end`, kind: "askEnd", at: end },
    ],
    focus: frameOf(
      [start, end],
      geodesicDistanceM(
        { lon: start[0], lat: start[1] },
        { lon: end[0], lat: end[1] },
      ) * 0.5,
    ),
  }, input.border);
}

function nearest(anchor: Position, sites: readonly DiagramSite[]): DiagramSite {
  let best = sites[0]!;
  let bestDistance = Infinity;
  for (const site of sites) {
    const d = geodesicDistanceM(
      { lon: anchor[0], lat: anchor[1] },
      { lon: site.at[0], lat: site.at[1] },
    );
    if (d < bestDistance) {
      bestDistance = d;
      best = site;
    }
  }
  return best;
}

/** The Voronoi cell of `site` among `sites`, inside `frame`. */
function cellOf(
  site: DiagramSite,
  sites: readonly DiagramSite[],
  frame: MultiPoly,
): MultiPoly {
  let cell = frame;
  for (const other of sites) {
    if (other.id === site.id) continue;
    cell = intersect(cell, closerTo(site.at, other.at, frame));
    if (cell.length === 0) break;
  }
  return cell;
}

function featurePoints(
  id: string,
  sites: readonly DiagramSite[],
): DiagramPoint[] {
  return sites.map((s) => ({
    id: `${id}:feature:${s.id}`,
    kind: "feature",
    at: s.at,
    name: s.name,
  }));
}

/**
 * Matching a place: the Voronoi cell of the seekers' nearest feature. Yes is
 * inside it (the hider's nearest feature is the same one).
 */
export function voronoiGeometry(
  input: Common & {
    readonly anchor: Position;
    readonly sites: readonly DiagramSite[];
    readonly answer: "yes" | "no";
  },
): QuestionGeometry {
  const mine = nearest(input.anchor, input.sites);
  const cell = cellOf(mine, input.sites, input.border);
  return finish({
    id: input.id,
    variant: "voronoi",
    category: "matching",
    regions: [
      make(`${input.id}:yes`, "yes", input.answer === "yes", cell),
      make(
        `${input.id}:no`,
        "no",
        input.answer === "no",
        subtract(input.border, cell),
      ),
    ],
    lines: [],
    points: [
      { id: `${input.id}:ask`, kind: "ask", at: input.anchor },
      ...featurePoints(input.id, input.sites),
    ],
    focus: frameOf([input.anchor, ...input.sites.map((s) => s.at)]),
  }, input.border);
}

/**
 * Measuring: the seekers are `r` from the nearest feature. Closer is inside
 * the buffer of `r` around every feature.
 */
export function measuringGeometry(
  input: Common & {
    readonly anchor: Position;
    readonly sites: readonly DiagramSite[];
    readonly answer: "closer" | "further";
  },
): QuestionGeometry {
  const mine = nearest(input.anchor, input.sites);
  const radiusM = geodesicDistanceM(
    { lon: input.anchor[0], lat: input.anchor[1] },
    { lon: mine.at[0], lat: mine.at[1] },
  );
  const buffer = union(input.sites.map((s) => circleMulti(s.at, radiusM)));
  return finish({
    id: input.id,
    variant: "measuring",
    category: "measuring",
    regions: [
      make(
        `${input.id}:yes`,
        "yes",
        input.answer === "closer",
        intersect(input.border, buffer),
      ),
      make(
        `${input.id}:no`,
        "no",
        input.answer === "further",
        subtract(input.border, buffer),
      ),
    ],
    lines: [{
      id: `${input.id}:buffer`,
      kind: "buffer",
      lines: buffer.flatMap((polygon) =>
        polygon.map((ring) => ring.map((p): Position => p))
      ),
    }],
    points: [
      { id: `${input.id}:ask`, kind: "ask", at: input.anchor },
      ...featurePoints(input.id, input.sites),
    ],
    focus: frameOf(
      [input.anchor, ...input.sites.map((s) => s.at)],
      radiusM * 0.6,
    ),
  }, input.border);
}

/**
 * Tentacles: a circle around the seekers split into one region per option
 * (the cell of the option nearest to each point). The answered option is
 * amber, the others blue. No answer means the hider is out of reach.
 */
export function tentacleGeometry(
  input: Common & {
    readonly anchor: Position;
    readonly radiusM: number;
    readonly options: readonly DiagramSite[];
    /** The option the hider is nearest to, or `null` for out of reach. */
    readonly answer: string | null;
  },
): QuestionGeometry {
  const disc = circleMulti(input.anchor, input.radiusM);
  const inside = intersect(input.border, disc);
  const regions = input.options.map((option) =>
    make(
      `${input.id}:${option.id}`,
      input.answer === option.id ? "tentacleHit" : "tentacleOther",
      input.answer === option.id,
      cellOf(option, input.options, inside),
    )
  );
  if (input.answer === null) {
    regions.push(
      make(`${input.id}:out`, "no", true, subtract(input.border, disc)),
    );
  }
  return finish({
    id: input.id,
    variant: "tentacle",
    category: "tentacle",
    regions,
    lines: [{
      id: `${input.id}:radius`,
      kind: "radius",
      lines: disc[0]!.map((ring) => ring.map((p): Position => p)),
    }],
    points: [
      { id: `${input.id}:ask`, kind: "ask", at: input.anchor },
      ...featurePoints(input.id, input.options),
    ],
    focus: frameOf([input.anchor], input.radiusM * 1.15),
  }, input.border);
}

/** Matching an administrative division: yes is the seekers' own division. */
export function divisionGeometry(
  input: Common & {
    readonly anchor: Position;
    /** The seekers' division. */
    readonly division: MultiPoly;
    readonly answer: "yes" | "no";
  },
): QuestionGeometry {
  const inDivision = intersect(input.border, input.division);
  const [w, s, e, n] = boxOf(inDivision);
  return finish({
    id: input.id,
    variant: "divisionMatch",
    category: "matching",
    regions: [
      make(`${input.id}:yes`, "yes", input.answer === "yes", inDivision),
      make(
        `${input.id}:no`,
        "no",
        input.answer === "no",
        subtract(input.border, input.division),
      ),
    ],
    lines: [],
    points: [{ id: `${input.id}:ask`, kind: "ask", at: input.anchor }],
    focus: frameOf([[w, s], [e, n]]),
  }, input.border);
}

/**
 * Only where the seekers asked: a question whose shape is not drawn (it is
 * left to the elimination mask, or the map has no data for it).
 */
export function askPointGeometry(
  input: Common & {
    readonly anchor: Position;
    readonly category: QuestionCategory;
    readonly variant: QuestionVariant;
  },
): QuestionGeometry {
  return finish({
    id: input.id,
    variant: input.variant,
    category: input.category,
    regions: [],
    lines: [],
    points: [{ id: `${input.id}:ask`, kind: "ask", at: input.anchor }],
    focus: frameOf([input.anchor], 600),
  }, input.border);
}

/** Share of `border` covered by `area`, by area on the flat plane (0 to 1). */
export function areaShare(area: MultiPoly, border: MultiPoly): number {
  const [, s, , n] = boxOf(border);
  const k = Math.cos((s + n) / 2 * Math.PI / 180);
  const size = (multi: MultiPoly): number =>
    multi.reduce(
      (sum, polygon) =>
        sum + polygon.reduce(
          (acc, ring, i) =>
            acc + (i === 0 ? 1 : -1) * Math.abs(ringArea(ring)) * k,
          0,
        ),
      0,
    );
  const whole = size(border);
  return whole <= 0 ? 0 : Math.min(1, Math.max(0, size(area) / whole));
}

/** Whether `point` is inside `multi` (holes respected). */
export function containsPoint(multi: MultiPoly, point: Position): boolean {
  return inMulti(point[0], point[1], multi);
}
