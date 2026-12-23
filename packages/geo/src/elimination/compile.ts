// Turns a constraint into what the engine tests (02 §4.3): a station filter
// (station constraints), an elevation test (sea level), or a `Region` with
// an optional polygon builder for the strict view. Everything is derived
// from the public inputs of the constraint and the map.

import {
  getQuestion,
  lengthIn,
  type PairedLength,
  type UnitSystem,
} from "@jetlag/rules";
import type { LayerFileKey, PointCategoryKey } from "../format/index.ts";
import {
  compareStableIds,
  geodesicDistanceCm,
  geodesicDistanceM,
  type LonLat,
  quantize,
} from "../geodesic.ts";
import { PointIndex, PolygonIndex, SegmentIndex } from "../indexes.ts";
import { BOUNDARY_TOLERANCE_M } from "../answer/prepared.ts";
import type { PreparedMap } from "../answer/prepared.ts";
import {
  type AnswerMap,
  type AnswerValue,
  type LayerFeature,
  type LonLatTuple,
  MATCHING_POINT_CATEGORY,
  MEASURING_AREA_LAYER,
  MEASURING_LINE_LAYER,
  MEASURING_POINT_CATEGORY,
  TENTACLE_METRO_ID,
  TENTACLE_METRO_LAYER,
  TENTACLE_POINT_CATEGORY,
} from "../answer/types.ts";
import { distanceToSegmentM } from "../shapes.ts";
import { lengthToCmExact } from "../units.ts";
import {
  capsuleRing,
  circleRing,
  halfPlaneRing,
  intersect,
  type MultiPoly,
  type Poly,
  subtract,
  unionAll,
  type Window,
} from "./geom.ts";
import {
  CellRegion,
  CirclesRegion,
  CloserToRegion,
  DiskRegion,
  DistanceRegion,
  IntersectionRegion,
  MembersSource,
  type NearestSource,
  PolygonRegion,
  type Region,
} from "./regions.ts";
import type {
  AskedQuestion,
  Constraint,
  PolygonRings,
  SkipReason,
} from "./types.ts";

/** What a constraint turns into. */
export type Compiled =
  | { readonly kind: "skip"; readonly reason: SkipReason }
  | {
    readonly kind: "stations";
    /** True when the station stays. */
    keep(station: number): boolean;
    readonly code: string;
    readonly params: Params;
  }
  | {
    readonly kind: "region";
    readonly region: Region;
    readonly code: string;
    readonly params: Params;
    /**
     * The region as a polygon inside the window, for the strict view. Absent
     * when no polygon form exists (water-snapping landmass cells, street
     * cells, sea-level contours, metro line cells).
     */
    polygon?(window: Window): MultiPoly;
  };

export type Params = Readonly<Record<string, string | number>>;

/** Per-map data shared by all constraints. */
export type CompileContext = {
  readonly map: AnswerMap;
  /** False when the map has no DEM. */
  readonly hasDem: boolean;
  readonly prepared: PreparedMap;
  readonly units: UnitSystem;
  /** Zone radius, exact. */
  readonly zoneRadiusM: number;
  readonly zoneRadiusCm: number;
  readonly features: FeatureCache;
};

const skip = (reason: SkipReason): Compiled => ({ kind: "skip", reason });

const lonLat = (p: { lon: number; lat: number }): LonLat => quantize(p);

// ---- Layer feature helpers ----------------------------------------------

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

function polygonInput(f: LayerFeature) {
  return {
    id: f.id,
    polygons: f.geometry.type !== "MultiPolygon"
      ? []
      : f.geometry.coordinates.map((rings) =>
        rings.map((r) => flatten(r, true))
      ),
  };
}

function ringsToPoly(rings: PolygonRings): Poly {
  return rings.map((r) => {
    const ring: [number, number][] = r.map((v) => [v[0], v[1]]);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first !== undefined && last !== undefined) {
      if (first[0] !== last[0] || first[1] !== last[1]) {
        ring.push([first[0], first[1]]);
      }
    }
    return ring;
  });
}

/** A feature's polygons as a multipolygon in lon/lat. */
function featureMulti(f: LayerFeature): MultiPoly {
  if (f.geometry.type !== "MultiPolygon") return [];
  return f.geometry.coordinates.map((rings) => ringsToPoly(rings));
}

/** A polygon index over a multipolygon in lon/lat (closed rings). */
function indexOfMulti(id: string, multi: MultiPoly): PolygonIndex {
  return new PolygonIndex([{
    id,
    polygons: multi.map((poly) =>
      poly.map((ring) => flatten(ring as readonly LonLatTuple[], true))
    ),
  }]);
}

/** Indexes over single features of the raw layers, built on demand. */
export class FeatureCache {
  readonly #map: AnswerMap;
  readonly #polygons = new Map<string, PolygonIndex>();
  readonly #lines = new Map<string, SegmentIndex>();

  constructor(map: AnswerMap) {
    this.#map = map;
  }

  features(key: LayerFileKey): readonly LayerFeature[] {
    return this.#map.layers[key] ?? [];
  }

  /** An index over one polygon feature. */
  polygons(key: LayerFileKey, id: string): PolygonIndex {
    const cacheKey = `${key}/${id}`;
    let index = this.#polygons.get(cacheKey);
    if (index === undefined) {
      index = new PolygonIndex(
        this.features(key).filter((f) => f.id === id).map(polygonInput),
      );
      this.#polygons.set(cacheKey, index);
    }
    return index;
  }

  /**
   * An index over the union of the layer's polygons: shared edges between
   * features are gone, so the boundary distance is that of the union.
   */
  union(key: LayerFileKey): PolygonIndex {
    const cacheKey = `${key}/*`;
    let index = this.#polygons.get(cacheKey);
    if (index === undefined) {
      index = indexOfMulti(
        "union",
        unionAll(this.features(key).map(featureMulti)),
      );
      this.#polygons.set(cacheKey, index);
    }
    return index;
  }

  /** An index over the lines of one line feature. */
  line(key: LayerFileKey, id: string): SegmentIndex {
    const cacheKey = `${key}/${id}`;
    let index = this.#lines.get(cacheKey);
    if (index === undefined) {
      const lines = this.features(key).filter((f) => f.id === id).flatMap(
        (f) =>
          f.geometry.type === "MultiLineString"
            ? f.geometry.coordinates.map((c) => ({
              id: f.id,
              coords: flatten(c, false),
            }))
            : [],
      );
      index = new SegmentIndex(lines);
      this.#lines.set(cacheKey, index);
    }
    return index;
  }
}

// ---- Codes ---------------------------------------------------------------

function outcome(answer: AnswerValue): string {
  return typeof answer === "string" ? answer : "place";
}

function questionCode(question: string, answer: AnswerValue) {
  const family = question.split(".")[0]!;
  return {
    code: `elimination.${family}.${outcome(answer)}`,
    params: { question } as Params,
  };
}

// ---- Entry point -----------------------------------------------------------

export function compileConstraint(
  ctx: CompileContext,
  constraint: Constraint,
): Compiled {
  const spec = constraint.spec;
  switch (spec.kind) {
    case "question":
      return compileQuestion(ctx, spec.asked, spec.answer);
    case "outside_circles":
    case "inside_circles": {
      const outside = spec.kind === "outside_circles";
      const centers = spec.centers.map(lonLat);
      const radiusCm = lengthToCmExact(spec.radius);
      return {
        kind: "region",
        region: new CirclesRegion(centers, radiusCm, outside),
        code: `elimination.implicit.${spec.kind}`,
        params: {},
        polygon(w) {
          const disks = centers.map((c): MultiPoly => [[
            circleRing(c, radiusCm / 100),
          ]]);
          if (outside) return subtract([[w.ring]], unionAll(disks));
          return disks.reduce(
            (acc, d) => intersect(acc, d),
            [[w.ring]] as MultiPoly,
          );
        },
      };
    }
    case "closer_to": {
      const near = lonLat(spec.near);
      const far = lonLat(spec.far);
      return {
        kind: "region",
        region: new CloserToRegion(near, far, true),
        code: "elimination.implicit.closer_to",
        params: {},
        polygon: (w) => closerPolygon(near, far, w, true),
      };
    }
    case "seekers_in_zone": {
      const positions = spec.positions.map(lonLat);
      const stations = ctx.prepared.index.stations;
      return {
        kind: "stations",
        keep: (s) =>
          positions.some((p) =>
            geodesicDistanceCm(
              { lon: stations.lon[s]!, lat: stations.lat[s]! },
              p,
            ) <=
              ctx.zoneRadiusCm
          ),
        code: "elimination.implicit.seekers_in_zone",
        params: {},
      };
    }
    case "stations": {
      const stations = ctx.prepared.index.stations;
      const set = new Set<number>();
      for (const id of spec.ids) {
        const i = stations.indexOf(id);
        if (i >= 0) set.add(i);
      }
      if (set.size !== spec.ids.length) return skip("inconsistent");
      return {
        kind: "stations",
        keep: spec.relation === "only" ? (s) => set.has(s) : (s) => !set.has(s),
        code: `elimination.manual.stations_${spec.relation}`,
        params: {},
      };
    }
    case "eliminate_area": {
      const drawn = unionAll(
        spec.polygons.map((rings): MultiPoly => [ringsToPoly(rings)]),
      );
      const index = indexOfMulti("area", drawn);
      return {
        kind: "region",
        region: new PolygonRegion(
          index,
          false,
          (p) => index.locate(quantize(p)).length === 0,
          { tight: true, slackM: 0 },
        ),
        code: "elimination.manual.area",
        params: {},
        polygon: (w) => subtract([[w.ring]], drawn),
      };
    }
  }
}

// ---- Questions -------------------------------------------------------------

function compileQuestion(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
): Compiled {
  const q = asked.question;
  const base = questionCode(q, answer);
  const region = (
    r: Region,
    polygon?: (w: Window) => MultiPoly,
  ): Compiled => ({
    kind: "region",
    region: r,
    ...base,
    ...(polygon === undefined ? {} : { polygon }),
  });

  if (q.startsWith("radar.")) {
    const a = lonLat((asked as { anchor: LonLat }).anchor);
    const radiusCm = q === "radar.choose"
      ? lengthToCmExact(
        (asked as { distance: Parameters<typeof lengthToCmExact>[0] }).distance,
      )
      : lengthToCmExact(
        lengthIn(getQuestion(q as "radar.r1").param as PairedLength, ctx.units),
      );
    if (!(radiusCm > 0)) return skip("inconsistent");
    if (answer !== "yes" && answer !== "no") return skip("inconsistent");
    const yes = answer === "yes";
    return region(
      new DiskRegion(a, radiusCm, yes),
      (w) => diskPolygon(a, radiusCm / 100, yes, w),
    );
  }

  if (q.startsWith("thermometer.")) {
    const { start, end } = asked as {
      start: LonLat;
      end: LonLat;
    };
    const s = lonLat(start);
    const e = lonLat(end);
    if (answer === "hotter") {
      return region(
        new CloserToRegion(e, s, false),
        (w) => closerPolygon(e, s, w, false),
      );
    }
    if (answer === "colder") {
      return region(
        new CloserToRegion(s, e, true),
        (w) => closerPolygon(s, e, w, true),
      );
    }
    return skip("inconsistent");
  }

  if (/^matching\.admin_[1-4]$/.test(q)) {
    return compileAdmin(ctx, asked, answer, Number(q.slice(-1)), region);
  }
  if (q in MATCHING_POINT_CATEGORY) {
    return compileMatchingPoint(
      ctx,
      asked,
      answer,
      MATCHING_POINT_CATEGORY[q as keyof typeof MATCHING_POINT_CATEGORY],
      region,
    );
  }
  if (q === "matching.landmass") {
    return compileLandmass(ctx, asked, answer, region);
  }
  if (q === "matching.street_or_path") {
    return compileStreet(ctx, asked, answer, region);
  }
  if (q === "matching.station_name_length") {
    const { seekerStation } = asked as { seekerStation: string };
    const stations = ctx.prepared.index.stations;
    const i = stations.indexOf(seekerStation);
    if (i < 0 || (answer !== "yes" && answer !== "no")) {
      return skip("inconsistent");
    }
    const length = stations.nameLength[i]!;
    const yes = answer === "yes";
    return {
      kind: "stations",
      keep: (s) => (stations.nameLength[s] === length) === yes,
      ...base,
    };
  }
  if (q === "matching.transit_line") {
    const { pattern: index } = asked as { pattern: number };
    const pattern = ctx.prepared.index.patterns[index];
    if (pattern === undefined || (answer !== "yes" && answer !== "no")) {
      return skip("inconsistent");
    }
    const stops = new Set<number>();
    pattern.stations.forEach((s, i) => {
      if (pattern.stops[i] === true) stops.add(s);
    });
    const yes = answer === "yes";
    return {
      kind: "stations",
      keep: (s) => stops.has(s) === yes,
      ...base,
    };
  }
  if (q.startsWith("measuring.")) {
    return compileMeasuring(ctx, asked, answer, region);
  }
  if (q.startsWith("tentacle.")) {
    return compileTentacle(ctx, asked, answer, region);
  }
  return skip("inconsistent");
}

type MakeRegion = (
  r: Region,
  polygon?: (w: Window) => MultiPoly,
) => Compiled;

// ---- Matching: admin divisions and landmass ---------------------------------

function compileAdmin(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  level: number,
  region: MakeRegion,
): Compiled {
  const key = `admin_division_${level}` as LayerFileKey;
  const layer = ctx.prepared.area(key);
  const a = lonLat((asked as { anchor: LonLat }).anchor);
  const da = layer.divisionAt(a);
  const union = ctx.features.union(key);
  const unionMulti = () =>
    unionAll(ctx.features.features(key).map(featureMulti));
  const options = (tight: boolean) => ({ tight, slackM: BOUNDARY_TOLERANCE_M });

  if (answer === "null") {
    if (da !== null) return skip("inconsistent");
    // Outside all divisions.
    return region(
      new PolygonRegion(
        union,
        false,
        (p) => layer.divisionAt(p) === null,
        options(true),
      ),
      (w) => subtract([[w.ring]], unionMulti()),
    );
  }
  if (answer !== "yes" && answer !== "no") return skip("inconsistent");
  if (da === null) {
    if (answer === "yes") return skip("inconsistent");
    // The hider is in some division.
    return region(
      new PolygonRegion(
        union,
        true,
        (p) => layer.divisionAt(p) !== null,
        options(true),
      ),
      (w) => intersect([[w.ring]], unionMulti()),
    );
  }
  const one = ctx.features.polygons(key, da.id);
  const feature = ctx.features.features(key).find((f) => f.id === da.id)!;
  const yes = answer === "yes";
  return region(
    new PolygonRegion(
      one,
      yes,
      (p) => (layer.divisionAt(p)?.id === da.id) === yes,
      options(true),
    ),
    (w) =>
      yes
        ? intersect([[w.ring]], featureMulti(feature))
        : subtract([[w.ring]], featureMulti(feature)),
  );
}

function compileLandmass(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  region: MakeRegion,
): Compiled {
  const layer = ctx.prepared.area("landmass");
  const la = layer.landmassAt(lonLat((asked as { anchor: LonLat }).anchor));
  if (la === null) {
    return skip(answer === "null" ? "no_constraint" : "inconsistent");
  }
  if (answer !== "yes" && answer !== "no") return skip("inconsistent");
  const members = ctx.features.features("landmass").map((f) => {
    const index = ctx.features.polygons("landmass", f.id);
    return {
      id: f.id,
      distanceM: (p: LonLat) => index.nearest(p)?.distanceM ?? Infinity,
    };
  });
  // TODO(GEO-compute): polygon form (water points snap to the nearest landmass).
  return region(
    new CellRegion(new MembersSource(members), la.id, answer === "yes"),
  );
}

// ---- Matching: nearest point feature -----------------------------------------

function pointSource(
  ctx: CompileContext,
  key: PointCategoryKey,
):
  | { source: NearestSource; set: NonNullable<ReturnType<typeof categoryOf>> }
  | null {
  const set = categoryOf(ctx, key);
  if (set === null) return null;
  return {
    set,
    source: {
      nearestTwo: (p) =>
        set.index.nearest(p, 2).map((h) => ({
          id: h.id,
          distanceM: h.distanceM,
          distanceCm: h.distanceCm,
        })),
      distanceTo: (id, p) => {
        const i = set.indexOf(id);
        return i < 0
          ? Infinity
          : geodesicDistanceM(p, { lon: set.lon[i]!, lat: set.lat[i]! });
      },
    },
  };
}

function categoryOf(ctx: CompileContext, key: PointCategoryKey) {
  const set = ctx.prepared.index.categories.get(key);
  return set === undefined || set.count === 0 ? null : set;
}

function compileMatchingPoint(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  key: PointCategoryKey,
  region: MakeRegion,
): Compiled {
  const found = pointSource(ctx, key);
  if (found === null) {
    return skip(answer === "null" ? "no_constraint" : "inconsistent");
  }
  if (answer !== "yes" && answer !== "no") return skip("inconsistent");
  const { set, source } = found;
  const a = lonLat((asked as { anchor: LonLat }).anchor);
  const nearest = set.index.nearest(a, 1)[0]!;
  const yes = answer === "yes";
  const target = { lon: set.lon[nearest.index]!, lat: set.lat[nearest.index]! };
  return region(
    new CellRegion(source, nearest.id, yes),
    (w) => {
      const cell = voronoiPolygon(
        target,
        (reach) =>
          set.index.within(target, reach).filter((h) => h.id !== nearest.id)
            .map((
              h,
            ) => ({ lon: set.lon[h.index]!, lat: set.lat[h.index]! })),
        w,
      );
      return yes ? cell : subtract([[w.ring]], cell);
    },
  );
}

function compileStreet(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  region: MakeRegion,
): Compiled {
  const layer = ctx.prepared.streets();
  if (layer.empty) {
    return skip(answer === "null" ? "no_constraint" : "inconsistent");
  }
  if (answer !== "yes" && answer !== "no") return skip("inconsistent");
  const a = lonLat((asked as { anchor: LonLat }).anchor);
  const target = layer.nearest(a)!.id;
  // TODO(GEO-compute): polygon form (street cells are not polygonal).
  return region(
    new CellRegion(
      {
        nearestTwo: (p) => layer.nearestTwo(p),
        distanceTo: (id, p) => layer.distanceTo(id, p) ?? Infinity,
      },
      target,
      answer === "yes",
    ),
  );
}

// ---- Measuring -------------------------------------------------------------------

/** Ground elevation in decimetres, rounded away from zero like the answer engine. */
function elevationDm(ctx: CompileContext, p: LonLat): number {
  const e = ctx.map.dem.elevationM(p.lon, p.lat);
  if (!Number.isFinite(e)) throw new RangeError("DEM has no value here");
  const dm = Math.sign(e) * Math.round(Math.abs(e) * 10);
  return dm === 0 ? 0 : dm;
}

function compileMeasuring(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  region: MakeRegion,
): Compiled {
  const q = asked.question;
  const anchor = asked as { anchor: LonLat; seekerElevationDm?: number };
  const a = lonLat(anchor.anchor);
  const base = questionCode(q, answer);
  if (q === "measuring.sea_level") {
    if (answer !== "closer" && answer !== "further") {
      return skip("inconsistent");
    }
    let seekerDm = anchor.seekerElevationDm;
    if (seekerDm === undefined) {
      if (!ctx.hasDem) return skip("needs_dem");
      seekerDm = elevationDm(ctx, a);
    }
    const eA = Math.abs(seekerDm);
    const fi = ctx.prepared.index.featureIndex;
    // The smallest tabulated radius that covers the zone. A larger disk only
    // widens the bounds, so the test stays safe; no radius means no test.
    let radiusIndex = -1;
    fi.elevationRadiiM.forEach((r, i) => {
      if (
        r >= ctx.zoneRadiusM - 1e-6 &&
        (radiusIndex < 0 || r < fi.elevationRadiiM[radiusIndex]!)
      ) radiusIndex = i;
    });
    const closer = answer === "closer";
    return {
      kind: "stations",
      keep: (s) => {
        if (radiusIndex < 0) return true;
        // Closer: some point of the zone has abs(e) <= abs(eA).
        // Further: some point has abs(e) > abs(eA).
        return closer
          ? fi.minAbsElevationDm(radiusIndex, s) <= eA
          : fi.maxAbsElevationDm(radiusIndex, s) > eA;
      },
      ...base,
    };
  }

  let f: (p: LonLat) => number | null;
  let buffer: (dM: number, w: Window) => MultiPoly;
  if (q in MEASURING_POINT_CATEGORY) {
    const key =
      MEASURING_POINT_CATEGORY[q as keyof typeof MEASURING_POINT_CATEGORY];
    const set = categoryOf(ctx, key);
    f = (p) =>
      set === null ? null : set.index.nearest(p, 1)[0]?.distanceCm ?? null;
    buffer = (d, w) =>
      set === null ? [] : pointBuffer(set.index, set.lon, set.lat, d, w);
  } else if (q in MEASURING_LINE_LAYER) {
    const key = MEASURING_LINE_LAYER[q as keyof typeof MEASURING_LINE_LAYER];
    const layer = ctx.prepared.line(key);
    f = (p) => layer.nearest(p)?.distanceCm ?? null;
    buffer = (d, w) => lineBuffer(ctx.features.features(key), d, w);
  } else if (q in MEASURING_AREA_LAYER) {
    const key = MEASURING_AREA_LAYER[q as keyof typeof MEASURING_AREA_LAYER];
    const layer = ctx.prepared.area(key);
    f = (p) => layer.distance(p)?.distanceCm ?? null;
    buffer = (d, w) => areaBuffer(ctx.features.features(key), d, w);
  } else {
    return skip("inconsistent");
  }
  const dACm = f(a);
  if (dACm === null) {
    return skip(answer === "null" ? "no_constraint" : "inconsistent");
  }
  if (answer !== "closer" && answer !== "further") return skip("inconsistent");
  const closer = answer === "closer";
  return region(
    new DistanceRegion((p) => f(p) ?? Infinity, dACm, closer),
    (w) => {
      const near = intersect(buffer(dACm / 100, w), [[w.ring]]);
      return closer ? near : subtract([[w.ring]], near);
    },
  );
}

// ---- Tentacles --------------------------------------------------------------------

function compileTentacle(
  ctx: CompileContext,
  asked: AskedQuestion,
  answer: AnswerValue,
  region: MakeRegion,
): Compiled {
  const q = asked.question;
  const a = lonLat((asked as { anchor: LonLat }).anchor);
  const param = getQuestion(q as "tentacle.museums").param as PairedLength;
  const radiusCm = lengthToCmExact(lengthIn(param, ctx.units));

  type Member = { id: string; distanceM(p: LonLat): number };
  let members: Member[];
  let pointAtId: ((id: string) => LonLat) | null = null;
  if (q === TENTACLE_METRO_ID) {
    const lines = ctx.prepared.line(TENTACLE_METRO_LAYER);
    members = lines.within(a, radiusCm).map((m) => {
      const index = ctx.features.line(TENTACLE_METRO_LAYER, m.id);
      return {
        id: m.id,
        distanceM: (p: LonLat) => index.nearest(p)?.distanceM ?? Infinity,
      };
    });
  } else {
    const key =
      TENTACLE_POINT_CATEGORY[q as keyof typeof TENTACLE_POINT_CATEGORY];
    const set = categoryOf(ctx, key);
    members = set === null ? [] : set.index.within(a, radiusCm / 100 + 0.01)
      .filter((h) => h.distanceCm <= radiusCm).map((h) => {
        const at = { lon: set.lon[h.index]!, lat: set.lat[h.index]! };
        return { id: h.id, distanceM: (p: LonLat) => geodesicDistanceM(p, at) };
      });
    pointAtId = (id) => {
      const i = set!.indexOf(id);
      return { lon: set!.lon[i]!, lat: set!.lat[i]! };
    };
  }
  members.sort((x, y) => compareStableIds(x.id, y.id));

  const reach = (inside: boolean) => new DiskRegion(a, radiusCm, inside);
  if (answer === "not_within_reach") {
    return region(
      reach(false),
      (w) => diskPolygon(a, radiusCm / 100, false, w),
    );
  }
  if (answer === "null") {
    if (members.length > 0) return skip("inconsistent");
    return region(reach(true), (w) => diskPolygon(a, radiusCm / 100, true, w));
  }
  if (typeof answer !== "object") return skip("inconsistent");
  const place = answer.place;
  if (!members.some((m) => m.id === place)) return skip("inconsistent");
  const cell = new CellRegion(new MembersSource(members), place, true);
  const built = region(new IntersectionRegion([reach(true), cell]));
  if (pointAtId === null || built.kind !== "region") return built;
  const toPoint = pointAtId;
  return {
    ...built,
    polygon: (w) => {
      const target = toPoint(place);
      const others = members.filter((m) => m.id !== place).map((m) =>
        toPoint(m.id)
      );
      const disk = diskPolygon(a, radiusCm / 100, true, w);
      return intersect(disk, voronoiPolygon(target, () => others, w));
    },
  };
}

// ---- Polygons --------------------------------------------------------------------

function diskPolygon(
  c: LonLat,
  radiusM: number,
  inside: boolean,
  w: Window,
): MultiPoly {
  const disk: MultiPoly = [[circleRing(c, radiusM)]];
  return inside ? disk : subtract([[w.ring]], disk);
}

function closerPolygon(
  near: LonLat,
  far: LonLat,
  w: Window,
  tieInside: boolean,
): MultiPoly {
  if (near.lon === far.lon && near.lat === far.lat) {
    return tieInside ? [[w.ring]] : [];
  }
  return intersect([[halfPlaneRing(near, far, w)]], [[w.ring]]);
}

/**
 * The Voronoi cell of `target` inside the window: every other feature whose
 * bisector can reach the window cuts off a half plane.
 */
function voronoiPolygon(
  target: LonLat,
  others: (reachM: number) => readonly LonLat[],
  w: Window,
): MultiPoly {
  const farthest = geodesicDistanceM(target, w.centre) + w.radiusM;
  let cell: MultiPoly = [[w.ring]];
  for (const q of others(2 * farthest + 10)) {
    cell = intersect(cell, [[halfPlaneRing(target, q, w)]]);
    if (cell.length === 0) break;
  }
  return cell;
}

// ---- Buffers -----------------------------------------------------------------------

function pointBuffer(
  index: PointIndex,
  lon: Float64Array,
  lat: Float64Array,
  dM: number,
  w: Window,
): MultiPoly {
  const reach = dM + w.radiusM + 1;
  const disks = index.within(w.centre, reach).map((h): MultiPoly => [[
    circleRing({ lon: lon[h.index]!, lat: lat[h.index]! }, dM),
  ]]);
  return unionAll(disks);
}

/** Capsules around the segments of the lines that come near the window. */
function segmentCapsules(
  lines: readonly (readonly LonLatTuple[])[],
  dM: number,
  w: Window,
): MultiPoly[] {
  const out: MultiPoly[] = [];
  const near = dM + w.radiusM;
  for (const line of lines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = { lon: line[i]![0], lat: line[i]![1] };
      const b = { lon: line[i + 1]![0], lat: line[i + 1]![1] };
      if (distanceToSegmentM(w.centre, a, b) <= near) {
        out.push([[capsuleRing(a, b, dM)]]);
      }
    }
  }
  return out;
}

function lineBuffer(
  features: readonly LayerFeature[],
  dM: number,
  w: Window,
): MultiPoly {
  const lines = features.flatMap((f) =>
    f.geometry.type === "MultiLineString" ? f.geometry.coordinates : []
  );
  return unionAll(segmentCapsules(lines, dM, w));
}

/** The area itself plus a buffer around its boundary. */
function areaBuffer(
  features: readonly LayerFeature[],
  dM: number,
  w: Window,
): MultiPoly {
  const polys = features.flatMap(featureMulti);
  const rings = features.flatMap((f) =>
    f.geometry.type === "MultiPolygon" ? f.geometry.coordinates.flat() : []
  );
  return unionAll([polys, ...segmentCapsules(rings, dM, w)]);
}
