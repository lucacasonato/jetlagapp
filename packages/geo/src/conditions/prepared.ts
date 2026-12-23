// Derived data for the condition engine, built once per `ConditionMap`
// object: the pattern shapes as one segment index, the arc length of every
// station along its pattern, and the named streets.

import { geodesicDistanceM, type LonLat } from "../geodesic.ts";
import { type LineInput, SegmentIndex } from "../indexes.ts";
import { prepareAnswerMap, type PreparedMap } from "../answer/index.ts";
import { nearestOnSegment } from "../shapes.ts";
import type { ConditionMap } from "./types.ts";

/** A pattern shape with cumulative arc length (metres) at each vertex. */
export class PatternGeometry {
  readonly shape: Float64Array;
  /** Arc length at each vertex, `cum[0] = 0`. */
  readonly cum: Float64Array;
  /** Arc position of each entry of the pattern's station list. */
  readonly stationArc: Float64Array;

  constructor(
    shape: Float64Array,
    stationPoint: (entry: number) => LonLat,
    entries: number,
  ) {
    this.shape = shape;
    const n = shape.length >> 1;
    this.cum = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      this.cum[i] = this.cum[i - 1]! +
        geodesicDistanceM(this.vertex(i - 1), this.vertex(i));
    }
    this.stationArc = new Float64Array(entries);
    let from = 0;
    for (let k = 0; k < entries; k++) {
      const hit = this.project(stationPoint(k), from);
      // Entries are in travel order, so arcs never decrease.
      this.stationArc[k] = hit === null ? from : Math.max(hit.arcM, from);
      from = this.stationArc[k]!;
    }
  }

  get vertexCount(): number {
    return this.shape.length >> 1;
  }

  vertex(i: number): LonLat {
    return { lon: this.shape[2 * i]!, lat: this.shape[2 * i + 1]! };
  }

  get totalM(): number {
    const n = this.vertexCount;
    return n === 0 ? 0 : this.cum[n - 1]!;
  }

  /**
   * The nearest point of the shape to `p`: its distance and its arc position.
   * Only the part of the shape from arc `fromArcM` on is searched, which keeps
   * loops from matching an earlier pass. Null for a shape without segments.
   */
  project(
    p: LonLat,
    fromArcM = 0,
  ): { distanceM: number; arcM: number } | null {
    const n = this.vertexCount;
    if (n < 2) return null;
    let best: { distanceM: number; arcM: number } | null = null;
    for (let i = 0; i + 1 < n; i++) {
      if (this.cum[i + 1]! < fromArcM) continue;
      const a = this.vertex(i);
      const hit = nearestOnSegment(p, a, this.vertex(i + 1));
      const arcM = this.cum[i]! + geodesicDistanceM(a, hit);
      if (
        best === null || hit.distanceM < best.distanceM ||
        (hit.distanceM === best.distanceM && arcM < best.arcM)
      ) {
        best = { distanceM: hit.distanceM, arcM };
      }
    }
    return best;
  }
}

/** Everything the condition engine derives from one map. */
export class ConditionPrep {
  readonly answer: PreparedMap;
  readonly #map: ConditionMap;
  #lines: SegmentIndex | undefined;
  #geometry: (PatternGeometry | undefined)[] = [];
  #streets: SegmentIndex | null | undefined;

  constructor(map: ConditionMap) {
    this.#map = map;
    this.answer = prepareAnswerMap(map);
  }

  /** All pattern shapes; the segment id is the pattern index as a string. */
  get patternLines(): SegmentIndex {
    return this.#lines ??= new SegmentIndex(
      this.answer.index.patterns.map((p, i): LineInput => ({
        id: String(i),
        coords: p.shape,
      })),
    );
  }

  patternCount(): number {
    return this.answer.index.patterns.length;
  }

  patternGeometry(pattern: number): PatternGeometry {
    let g = this.#geometry[pattern];
    if (g === undefined) {
      const index = this.answer.index;
      const p = index.patterns[pattern];
      if (p === undefined) throw new RangeError(`no pattern ${pattern}`);
      const st = index.stations;
      g = new PatternGeometry(
        p.shape,
        (k) => {
          const s = p.stations[k]!;
          return { lon: st.lon[s]!, lat: st.lat[s]! };
        },
        p.stations.length,
      );
      this.#geometry[pattern] = g;
    }
    return g;
  }

  /** Segments of the named streets, by way id. Null: the map has none. */
  get streets(): SegmentIndex | null {
    if (this.#streets === undefined) {
      const ways = this.#map.streets;
      if (ways === undefined) {
        this.#streets = null;
      } else {
        const lines: LineInput[] = [];
        for (const w of ways) {
          if (w.name === undefined || w.name === "") continue;
          const coords = new Float64Array(w.line.length * 2);
          w.line.forEach((pt, i) => {
            coords[2 * i] = pt[0];
            coords[2 * i + 1] = pt[1];
          });
          lines.push({ id: w.id, coords });
        }
        this.#streets = new SegmentIndex(lines);
      }
    }
    return this.#streets;
  }
}

const cache = new WeakMap<ConditionMap, ConditionPrep>();

export function prepareConditions(map: ConditionMap): ConditionPrep {
  let prep = cache.get(map);
  if (prep === undefined) {
    prep = new ConditionPrep(map);
    cache.set(map, prep);
  }
  return prep;
}
