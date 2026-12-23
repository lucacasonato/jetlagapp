// Benchmark scaffolding for the geo engine on the Japan-scale synthetic map
// (05 §11.7, 05 §2.5.2). It builds deterministic query sets from the map's own
// stations and features. GEO-03/04 plug `computeAnswer` in.
//
// The synthetic generator produces the bundle only; layer files, streets and
// the DEM are marked absent in its manifest. So today the sets cover the
// questions that read the bundle (radar, thermometer, point-category matching,
// measuring and tentacle, station name length, transit line). The layer-based
// ones (admin, landmass, coastline, borders, street, sea level) need the
// generator to emit layer files first.
// TODO(GEO-03): benchmark the layer-based questions once the synthetic
// generator emits layer files and the DEM.
import {
  deltaDecode,
  type MapBundle,
  POINT_CATEGORY_KEYS,
} from "../src/format/index.ts";
import type {
  AnswerInput,
  PointE7,
  QuestionId,
  SeekerFix,
} from "../test/golden/types.ts";

/** p99 targets in milliseconds, large map, single core (05 §2.5.2). */
export const P99_TARGET_MS = {
  radar: 10,
  thermometer: 10,
  matching: 10,
  measuring: 10,
  tentacle: 50,
  /** Admin divisions and landmass (not yet in the query sets). */
  area: 20,
  /** Curse condition checks (GEO-05). */
  condition: 5,
} as const;

/** Small deterministic generator (xorshift32). Never `Math.random`. */
export function makeRng(seed: number): () => number {
  let x = seed | 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x1_0000_0000;
  };
}

const NOW = "2026-12-22T18:11:03Z";

function stationPoints(b: MapBundle): PointE7[] {
  const lon = deltaDecode(b.stations.lonE6);
  const lat = deltaDecode(b.stations.latE6);
  return lon.map((x, i) => [x * 10, lat[i]! * 10] as const);
}

export type Query = { family: keyof typeof P99_TARGET_MS; input: AnswerInput };

/**
 * `perKind` queries for each variant listed below. Seeker anchors and hider
 * points are random stations plus a jitter of up to about 1 km, so the
 * queries hit the same places the game would.
 */
export function buildQueries(
  bundle: MapBundle,
  perKind: number,
  seed = 1,
): Query[] {
  const rng = makeRng(seed);
  const stations = stationPoints(bundle);
  const pick = () => stations[Math.floor(rng() * stations.length)]!;
  const near = (p: PointE7): PointE7 => [
    p[0] + Math.round((rng() - 0.5) * 200_000),
    p[1] + Math.round((rng() - 0.5) * 200_000),
  ];
  const fix = (p: PointE7): SeekerFix => ({ at: p, accuracyM: 5 });
  const common = (h: PointE7) => ({
    units: "metric" as const,
    now: NOW,
    hider: { at: h, accuracyM: 5, age: "PT5S" },
  });
  const nonEmpty = (key: string) =>
    (bundle.stats.featureCounts as Record<string, number>)[key]! > 0;

  const out: Query[] = [];
  for (let n = 0; n < perKind; n++) {
    const a = pick();
    const h = near(pick());
    out.push(
      {
        family: "radar",
        input: { ...common(h), question: "radar.r5", anchor: fix(a) },
      },
      {
        family: "thermometer",
        input: {
          ...common(h),
          question: "thermometer.t3",
          start: fix(a),
          end: fix(near(a)),
        },
      },
    );
    for (const key of POINT_CATEGORY_KEYS) {
      if (!nonEmpty(key)) continue;
      const matching = `matching.${key}` as QuestionId;
      const measuring = `measuring.${key}` as QuestionId;
      if (
        key !== "rail_station" && key !== "post_office" &&
        key !== "any_transit_stop" && key !== "bridge"
      ) {
        out.push({
          family: "matching",
          input: {
            ...common(h),
            question: matching,
            anchor: fix(a),
          } as AnswerInput,
        });
      }
      if (
        key !== "post_office" && key !== "any_transit_stop" && key !== "bridge"
      ) {
        out.push({
          family: "measuring",
          input: {
            ...common(h),
            question: measuring,
            anchor: fix(a),
          } as AnswerInput,
        });
      }
    }
    for (
      const q of [
        "tentacle.museums",
        "tentacle.hospitals",
        "tentacle.zoos",
        "tentacle.amusement_parks",
      ] as const
    ) {
      out.push({
        family: "tentacle",
        input: { ...common(h), question: q, anchor: fix(a) },
      });
    }
  }
  return out;
}
