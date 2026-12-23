// A snapshot of geo results on the small synthetic map, as plain JSON. The
// Vitest suite and the Deno test both compute it and compare it with
// `golden.json`, so a result that depends on the runtime fails in one of them.
// Only integer centimetres and ids go in (the rounding the decisions use).
// Regenerate with `UPDATE_GOLDEN=1 pnpm exec vitest run packages/geo`.

import { geodesicDistanceCm, roundToCm } from "../geodesic.ts";
import { PolygonIndex, SegmentIndex } from "../indexes.ts";
import { buildMapIndex } from "../map-index.ts";
import { readBundle } from "../reader.ts";
import { distanceToPolylineM, nearestOnSegment } from "../shapes.ts";
import { lengthToCm } from "../units.ts";
import type { MapManifest } from "../format/index.ts";

export type GoldenSnapshot = Record<string, unknown>;

export async function computeGolden(
  bundleBytes: Uint8Array,
  manifest: MapManifest,
): Promise<GoldenSnapshot> {
  const bundle = await readBundle(bundleBytes, { manifest });
  const index = buildMapIndex(bundle);
  const st = index.stations;
  const n = st.count;
  const at = (i: number) => ({ lon: st.lon[i]!, lat: st.lat[i]! });

  const out: GoldenSnapshot = {
    mapVersionId: bundle.mapVersionId,
    stationCount: n,
  };

  // Reference distances (GeographicLib documentation values).
  out["reference"] = [
    geodesicDistanceCm({ lon: 174.81, lat: -41.32 }, { lon: -5.5, lat: 40.96 }),
    geodesicDistanceCm({ lon: 0, lat: 0 }, { lon: 1, lat: 0 }),
    geodesicDistanceCm({ lon: 0, lat: 90 }, { lon: 0, lat: -90 }),
    geodesicDistanceCm({ lon: 179.9, lat: 60 }, { lon: -179.9, lat: 60 }),
  ];

  // Station pairs.
  const pairs: number[] = [];
  for (let k = 0; k < 40; k++) {
    pairs.push(geodesicDistanceCm(at((k * 7) % n), at((k * 13 + 5) % n)));
  }
  out["stationPairsCm"] = pairs;

  // Nearest stations and point features from a few query points.
  const queries = [0, Math.floor(n / 3), Math.floor(n / 2), n - 1].map((i) => ({
    lon: st.lon[i]! + 0.0123457,
    lat: st.lat[i]! - 0.0098765,
  }));
  out["nearestStations"] = queries.map((q) =>
    st.index.nearest(q, 5).map((h) => [h.id, h.distanceCm])
  );
  out["withinStations"] = queries.map((q) =>
    st.index.within(q, 1500).map((h) => [h.id, h.distanceCm])
  );
  const categories: Record<string, unknown> = {};
  for (const [key, set] of index.categories) {
    if (set.count === 0) continue;
    categories[key] = queries.map((q) => {
      const h = set.index.nearest(q)[0]!;
      return [h.id, h.distanceCm, set.index.within(q, 3000).length];
    });
  }
  out["categories"] = categories;

  // Lines: pattern shapes.
  const shapes = index.patterns.slice(0, 12).map((p, i) => ({
    id: `pattern_${i}`,
    coords: p.shape,
  }));
  const segIndex = new SegmentIndex(shapes);
  out["patternNearest"] = queries.map((q) => {
    const h = segIndex.nearest(q);
    return h === null ? null : [h.id, h.distanceCm];
  });
  out["patternWithin"] = queries.map((q) =>
    segIndex.within(q, 2500).map((m) => [m.id, m.distanceCm])
  );
  out["polylineDistancesCm"] = queries.map((q) =>
    shapes.slice(0, 4).map((s) => roundToCm(distanceToPolylineM(q, s.coords)))
  );
  const seg = nearestOnSegment(
    queries[0]!,
    { lon: st.lon[1]!, lat: st.lat[1]! },
    { lon: st.lon[2]!, lat: st.lat[2]! },
  );
  out["segmentFoot"] = [
    roundToCm(seg.distanceM),
    roundToCm(seg.lon * 1e5),
    roundToCm(seg.lat * 1e5),
  ];

  // Border: grid of point-in-polygon tests and the distance from outside.
  const [minLon, minLat, maxLon, maxLat] = bundle.bbox.map((v) => v / 1e6) as [
    number,
    number,
    number,
    number,
  ];
  const grid: string[] = [];
  for (let y = 0; y < 12; y++) {
    let row = "";
    for (let x = 0; x < 24; x++) {
      const p = {
        lon: minLon + (maxLon - minLon) * (x + 0.5) / 24,
        lat: minLat + (maxLat - minLat) * (y + 0.5) / 12,
      };
      row += index.border.locate(p).length > 0 ? "#" : ".";
    }
    grid.push(row);
  }
  out["borderGrid"] = grid;
  const outside = { lon: minLon - 0.03, lat: minLat - 0.02 };
  out["borderFromOutsideCm"] = roundToCm(
    index.border.nearest(outside)!.distanceM,
  );

  // Polygons: nested squares, hole and ties.
  const squares = new PolygonIndex([
    { id: "b", polygons: [[[8, 47, 8.1, 47, 8.1, 47.1, 8, 47.1]]] },
    {
      id: "a",
      polygons: [[[8.05, 47.05, 8.15, 47.05, 8.15, 47.15, 8.05, 47.15]]],
    },
  ]);
  out["polygons"] = [
    squares.locate({ lon: 8.07, lat: 47.07 }),
    roundToCm(squares.nearest({ lon: 7.99, lat: 47.05 })!.distanceM),
  ];

  // Feature index.
  const fi = index.featureIndex;
  out["featureIndex"] = fi.nearestLayers.map((layer) => [
    layer,
    [0, 1, 2, 3].map((s) => fi.nearest(layer, s)),
  ]);

  // Units.
  out["lengthsCm"] = [
    lengthToCm({ unit: "mi", value: 0.25 }),
    lengthToCm({ unit: "mi", value: 0.5 }),
    lengthToCm({ unit: "ft", value: 10 }),
    lengthToCm({ unit: "m", value: 500 }),
  ];
  return out;
}
