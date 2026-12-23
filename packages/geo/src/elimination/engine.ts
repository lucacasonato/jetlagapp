// The seeker elimination engine (02 §4.4, §4.5).
//
// Station-level elimination from the constraint list: a station is a
// candidate while its zone meets each enabled constraint's region on its own
// (the hider moved between questions, 02 §4.1). In strict mode, constraints
// asked after the end game started must also meet jointly. The mask is built
// separately: border minus the union of the remaining zones.
//
// The engine is stateful only as a cache: a constraint that is unchanged
// between two calls is not recomputed, and a station already eliminated is
// not tested against later constraints.

import { lengthToCmExact, lengthToMetres } from "../units.ts";
import type { AnswerMap, Dem } from "../answer/types.ts";
import { prepareAnswerMap, type PreparedMap } from "../answer/prepared.ts";
import type { MapBundle } from "../format/index.ts";
import { unpackToDegrees } from "../map-index.ts";
import type { LonLat } from "../geodesic.ts";
import {
  compileConstraint,
  type CompileContext,
  type Compiled,
  FeatureCache,
} from "./compile.ts";
import {
  boxOf,
  circleRing,
  intersect,
  type MultiPoly,
  quantizeMulti,
  subtract,
  unionAll,
  windowFromBox,
} from "./geom.ts";
import {
  Clip,
  IntersectionRegion,
  type Region,
  zoneOverlaps,
} from "./regions.ts";
import type {
  Constraint,
  EliminatedStation,
  EliminationInput,
  EliminationReason,
  EliminationResult,
  MaskResult,
  SkipReason,
} from "./types.ts";

/** The map data the seekers hold. The DEM is optional (sea level needs it). */
export type EliminationMap = Omit<AnswerMap, "dem"> & {
  readonly dem?: Dem;
};

const NO_DEM: Dem = {
  elevationM() {
    throw new RangeError("this map has no DEM");
  },
};

/** Vertices of the zone disks in the mask (02 §4.5). */
const MASK_DISK_VERTICES = 64;

type Verdicts = Uint8Array; // 0 unknown, 1 keep, 2 eliminate

type Active = {
  readonly constraint: Constraint;
  readonly compiled: Exclude<Compiled, { kind: "skip" }>;
};

export class EliminationEngine {
  readonly prepared: PreparedMap;
  readonly #map: AnswerMap;
  readonly #hasDem: boolean;
  readonly #features: FeatureCache;
  readonly #clip: Clip;
  readonly #compiled = new Map<string, Compiled>();
  readonly #verdicts = new Map<string, Verdicts>();
  readonly #playable = new Map<number, Int8Array>();

  constructor(map: EliminationMap) {
    this.#hasDem = map.dem !== undefined;
    this.#map = { ...map, dem: map.dem ?? NO_DEM };
    this.prepared = prepareAnswerMap(this.#map);
    this.#features = new FeatureCache(this.#map);
    this.#clip = new Clip(this.prepared.index);
  }

  #context(input: EliminationInput): CompileContext {
    return {
      map: this.#map,
      hasDem: this.#hasDem,
      prepared: this.prepared,
      units: input.units,
      zoneRadiusM: lengthToMetres(input.zoneRadius),
      zoneRadiusCm: lengthToCmExact(input.zoneRadius),
      features: this.#features,
    };
  }

  #compile(
    ctx: CompileContext,
    input: EliminationInput,
    c: Constraint,
  ): { key: string; compiled: Compiled } {
    const key = JSON.stringify([
      input.units,
      ctx.zoneRadiusCm,
      c.spec,
    ]);
    let compiled = this.#compiled.get(key);
    if (compiled === undefined) {
      compiled = compileConstraint(ctx, c);
      this.#compiled.set(key, compiled);
    }
    return { key, compiled };
  }

  /** Which stations have a zone that lies entirely in the playable area. */
  #fullyPlayable(radiusM: number, s: number): boolean {
    const n = this.prepared.index.stations.count;
    const key = Math.round(radiusM * 1000);
    let cache = this.#playable.get(key);
    if (cache === undefined) {
      cache = new Int8Array(n);
      this.#playable.set(key, cache);
    }
    let v = cache[s]!;
    if (v === 0) {
      const st = this.prepared.index.stations;
      v = this.#clip.fullyPlayable(
          { lon: st.lon[s]!, lat: st.lat[s]! },
          radiusM,
        )
        ? 1
        : 2;
      cache[s] = v;
    }
    return v === 1;
  }

  #keeps(
    key: string,
    region: Region,
    s: number,
    radiusM: number,
    clip: boolean,
  ): boolean {
    const n = this.prepared.index.stations.count;
    const cacheKey = `${key}|${clip ? "c" : "u"}`;
    let verdicts = this.#verdicts.get(cacheKey);
    if (verdicts === undefined) {
      verdicts = new Uint8Array(n);
      this.#verdicts.set(cacheKey, verdicts);
    }
    let v = verdicts[s]!;
    if (v === 0) {
      const st = this.prepared.index.stations;
      const c: LonLat = { lon: st.lon[s]!, lat: st.lat[s]! };
      const keep = zoneOverlaps(
        region,
        c,
        radiusM,
        clip ? this.#clip : null,
        () => this.#fullyPlayable(radiusM, s),
      );
      v = keep ? 1 : 2;
      verdicts[s] = v;
    }
    return v === 1;
  }

  /** Active constraints (enabled, current generation) with what they compile to. */
  #activeConstraints(input: EliminationInput) {
    const ctx = this.#context(input);
    const active: (Active & { key: string })[] = [];
    const skipped: { constraintId: string; reason: SkipReason }[] = [];
    for (const constraint of input.constraints) {
      if (!constraint.enabled || constraint.generation !== input.generation) {
        continue;
      }
      const { key, compiled } = this.#compile(ctx, input, constraint);
      if (compiled.kind === "skip") {
        skipped.push({ constraintId: constraint.id, reason: compiled.reason });
      } else active.push({ constraint, compiled, key });
    }
    return { ctx, active, skipped };
  }

  eliminate(input: EliminationInput): EliminationResult {
    const { ctx, active, skipped } = this.#activeConstraints(input);
    const clip = input.clipZone !== false;
    const st = this.prepared.index.stations;
    const n = st.count;
    const radiusM = ctx.zoneRadiusM;
    const alive = new Uint8Array(n).fill(1);
    const reasons: (EliminationReason | undefined)[] = new Array(n);

    for (const { constraint, compiled, key } of active) {
      for (let s = 0; s < n; s++) {
        if (alive[s] === 0) continue;
        const keep = compiled.kind === "stations"
          ? compiled.keep(s)
          : this.#keeps(key, compiled.region, s, radiusM, clip);
        if (!keep) {
          alive[s] = 0;
          reasons[s] = {
            constraintId: constraint.id,
            code: compiled.code,
            params: compiled.params,
          };
        }
      }
    }

    // Strict: constraints of the end game must hold at one point together.
    let strictApplied = false;
    if (input.strict) {
      const joint = active.filter((a) =>
        a.constraint.inEndGame && a.compiled.kind === "region"
      );
      if (joint.length >= 2) {
        strictApplied = true;
        const region = new IntersectionRegion(
          joint.map((a) => (a.compiled as { region: Region }).region),
        );
        const key = "strict:" + joint.map((a) => a.key).join("&");
        const ids = joint.map((a) => a.constraint.id).join("+");
        for (let s = 0; s < n; s++) {
          if (alive[s] === 0) continue;
          if (!this.#keeps(key, region, s, radiusM, clip)) {
            alive[s] = 0;
            reasons[s] = {
              constraintId: ids,
              code: "elimination.strict.end_game",
              params: {},
            };
          }
        }
      }
    }

    const remaining: string[] = [];
    const eliminated: EliminatedStation[] = [];
    for (let s = 0; s < n; s++) {
      if (alive[s] === 1) remaining.push(st.ids[s]!);
      else eliminated.push({ station: st.ids[s]!, reason: reasons[s]! });
    }
    return {
      total: n,
      remaining,
      eliminated,
      skipped,
      applied: active.map((a) => a.constraint.id),
      strictApplied,
    };
  }

  /**
   * The elimination mask and, in strict mode, the strict view (02 §4.5).
   * `result` is the station result for the same input.
   */
  mask(input: EliminationInput, result?: EliminationResult): MaskResult {
    const res = result ?? this.eliminate(input);
    const { ctx, active } = this.#activeConstraints(input);
    const bundle = this.prepared.index.bundle;
    const st = this.prepared.index.stations;
    const radiusM = ctx.zoneRadiusM;

    const toMulti = (
      polygons: MapBundle["border"]["polygons"],
    ): MultiPoly =>
      polygons.map((poly) =>
        poly.rings.map((packed) => {
          const flat = unpackToDegrees(packed);
          const ring: [number, number][] = [];
          for (let i = 0; i < flat.length; i += 2) {
            ring.push([flat[i]!, flat[i + 1]!]);
          }
          const first = ring[0]!;
          const last = ring[ring.length - 1]!;
          if (first[0] !== last[0] || first[1] !== last[1]) {
            ring.push([first[0], first[1]]);
          }
          return ring;
        })
      );
    const border = toMulti(bundle.border.polygons);
    const exclusions = unionAll(
      bundle.exclusions.map((e) => toMulti(e.polygons)),
    );

    // Union of the remaining zones, bucketed on a grid, then merged.
    const cell = Math.max(0.05, 20 * radiusM / 111_000);
    const buckets = new Map<string, MultiPoly[]>();
    for (const id of res.remaining) {
      const s = st.indexOf(id);
      const c = { lon: st.lon[s]!, lat: st.lat[s]! };
      const key = `${Math.floor(c.lon / cell)}/${Math.floor(c.lat / cell)}`;
      const list = buckets.get(key) ?? [];
      list.push([[circleRing(c, radiusM, MASK_DISK_VERTICES)]]);
      buckets.set(key, list);
    }
    const keys = [...buckets.keys()].sort();
    let candidates = unionAll(keys.map((k) => unionAll(buckets.get(k)!)));
    if (input.clipZone !== false) {
      candidates = subtract(intersect(candidates, border), exclusions);
    }
    const mask = subtract(border, candidates);

    let strict: MultiPoly | null = null;
    const strictSkipped: string[] = [];
    if (input.strict) {
      strict = candidates;
      const box = boxOf(candidates);
      if (box !== null) {
        const window = windowFromBox(
          box.minLon - 0.001,
          box.minLat - 0.001,
          box.maxLon + 0.001,
          box.maxLat + 0.001,
        );
        for (const a of active) {
          if (!a.constraint.inEndGame || a.compiled.kind !== "region") continue;
          if (a.compiled.polygon === undefined) {
            strictSkipped.push(a.constraint.id);
            continue;
          }
          strict = intersect(strict, a.compiled.polygon(window));
        }
      }
    }
    return {
      mask: quantizeMulti(mask),
      candidates: quantizeMulti(candidates),
      strict: strict === null ? null : quantizeMulti(strict),
      strictSkipped,
    };
  }
}
