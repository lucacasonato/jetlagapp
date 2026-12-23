// The map for the condition fixtures (GEO-05): the golden map (GEO-02) with
// four more point categories, so every distance condition has a feature to
// measure to. Layout numbers are in the golden map's "mdeg" (1/1000 degree)
// unless a longitude is given in degrees.
//
// Added features (all on the equator, which is a geodesic, so distances along
// it are exact: 1e-7 degree of longitude is 1.1131949 cm):
//   commercial_airport  air-1  lon 0.5
//   post_office         po-1   lon 1.0
//   any_transit_stop    ts-1   lon 1.5,  ts-2  lon -1.5
//   bridge              br-1   lon -1.0
// The equator is inside the golden map's central sea, which does not matter:
// these categories are not the water layer.
//
// Everything else the fixtures use is in the golden map: the S1 stations on
// y=300, Mirror Lake (-900..-800, 300..360) with its island, the museum kit,
// and the streets at x 1000..1250.
import {
  checkBundle,
  deltaEncode,
  type MapBundle,
  MapBundle as MapBundleSchema,
  type PointCategoryKey,
} from "../../src/format/index.ts";
import type { ConditionMap } from "../../src/conditions/index.ts";
import { buildGoldenMap } from "../golden/map.ts";

type Added = { id: string; name: string; lon: number; lat: number };

/** Equator features, positions in degrees. */
export const ADDED: Partial<Record<PointCategoryKey, readonly Added[]>> = {
  commercial_airport: [{ id: "air-1", name: "Airport 1", lon: 0.5, lat: 0 }],
  post_office: [{ id: "po-1", name: "Post Office 1", lon: 1.0, lat: 0 }],
  any_transit_stop: [
    { id: "ts-1", name: "Stop 1", lon: 1.5, lat: 0 },
    { id: "ts-2", name: "Stop 2", lon: -1.5, lat: 0 },
  ],
  bridge: [{ id: "br-1", name: "Bridge 1", lon: -1.0, lat: 0 }],
};

let cached: Promise<ConditionMap> | undefined;

export function buildConditionsMap(): Promise<ConditionMap> {
  cached ??= (async () => {
    const golden = await buildGoldenMap();
    const bundle: MapBundle = structuredClone(golden.bundle);
    const str = (s: string): number => {
      const i = bundle.strings.indexOf(s);
      if (i >= 0) return i;
      bundle.strings.push(s);
      return bundle.strings.length - 1;
    };
    for (const entry of bundle.categories) {
      const added = ADDED[entry.key as PointCategoryKey];
      if (added === undefined) continue;
      const sorted = [...added].sort((a, b) => a.id < b.id ? -1 : 1);
      entry.features = {
        id: sorted.map((f) => f.id),
        name: sorted.map((f) => str(f.name)),
        lonE6: deltaEncode(sorted.map((f) => Math.round(f.lon * 1e6))),
        latE6: deltaEncode(sorted.map((f) => Math.round(f.lat * 1e6))),
        openingHours: sorted.map(() => -1),
        tz: sorted.map(() => -1),
        provenance: sorted.map(() => str("manual")),
      };
      bundle.stats.featureCounts[entry.key] = sorted.length;
    }
    const issues = checkBundle(bundle);
    if (issues.length > 0) {
      throw new Error(`conditions map is invalid: ${JSON.stringify(issues)}`);
    }
    return {
      bundle: MapBundleSchema.parse(bundle),
      layers: golden.layers,
      dem: golden.dem,
      streets: golden.streets.map((s) => ({
        id: s.id,
        ...(s.name === undefined ? {} : { name: s.name }),
        line: s.line,
      })),
    };
  })();
  return cached;
}
