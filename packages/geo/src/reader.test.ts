import { beforeAll, describe, expect, test } from "vitest";
import type { MapBundle } from "./format/index.ts";
import { compareStableIds, geodesicDistanceM } from "./geodesic.ts";
import { buildMapIndex, type MapIndex } from "./map-index.ts";
import { BundleReadError, gunzip, readBundle } from "./reader.ts";
import { type SmallMap, smallMap } from "./test-support/synthetic.ts";

let map: SmallMap;
let bundle: MapBundle;
let index: MapIndex;

beforeAll(async () => {
  map = await smallMap();
  bundle = await readBundle(map.bundleBytes, { manifest: map.manifest });
  index = buildMapIndex(bundle);
});

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof BundleReadError) return e.code;
    throw e;
  }
  return "ok";
}

describe("readBundle", () => {
  test("reads the synthetic small map and checks it against the manifest", () => {
    expect(bundle.mapVersionId).toBe(map.manifest.mapVersionId);
    expect(bundle.stations.id.length).toBe(map.manifest.stats.stationCount);
  });

  test("accepts plain JSON bytes as well as gzip", async () => {
    const json = await gunzip(map.bundleBytes);
    const again = await readBundle(json);
    expect(again).toEqual(bundle);
  });

  test("rejects bytes that do not match the manifest hash", async () => {
    const bytes = map.bundleBytes.slice();
    bytes[bytes.length - 12] = bytes[bytes.length - 12]! ^ 1;
    expect(await codeOf(readBundle(bytes, { manifest: map.manifest })))
      .toBe("hash_mismatch");
  });

  test("rejects a bundle for another map version", async () => {
    const files = map.manifest.files.map((f) => ({ ...f }));
    const other = {
      ...map.manifest,
      mapVersionId: `mv_${"0".repeat(64)}` as typeof map.manifest.mapVersionId,
      files,
    };
    // Same hash, different version id.
    expect(await codeOf(readBundle(map.bundleBytes, { manifest: other })))
      .toBe("version_mismatch");
  });

  test("rejects corrupt gzip, bad JSON and invalid bundles", async () => {
    const corrupt = map.bundleBytes.slice(0, 40);
    expect(await codeOf(readBundle(corrupt))).toBe("bad_gzip");
    expect(await codeOf(readBundle(new TextEncoder().encode("{nope"))))
      .toBe("bad_json");
    expect(await codeOf(readBundle(new TextEncoder().encode("{}"))))
      .toBe("invalid_bundle");
    const broken = JSON.parse(new TextDecoder().decode(
      await gunzip(map.bundleBytes),
    ));
    broken.stations.nameLength[0] += 1;
    expect(
      await codeOf(
        readBundle(new TextEncoder().encode(JSON.stringify(broken))),
      ),
    ).toBe("invalid_bundle");
  });
});

describe("buildMapIndex", () => {
  test("decodes stations to degrees", () => {
    const st = index.stations;
    expect(st.count).toBe(bundle.stations.id.length);
    let lon = 0;
    let lat = 0;
    for (let i = 0; i < st.count; i++) {
      lon += bundle.stations.lonE6[i]!;
      lat += bundle.stations.latE6[i]!;
      expect(st.lon[i]).toBe(lon / 1e6);
      expect(st.lat[i]).toBe(lat / 1e6);
    }
    expect(st.indexOf(st.ids[3]!)).toBe(3);
    expect(st.indexOf("nope")).toBe(-1);
    expect(st.names[0]).toBe(bundle.strings[bundle.stations.name[0]!]);
    expect(st.tz[0]).toBe(bundle.primaryTimeZone);
  });

  test("every station is inside the border and in its own nearest hit", () => {
    const st = index.stations;
    for (let i = 0; i < st.count; i++) {
      const p = { lon: st.lon[i]!, lat: st.lat[i]! };
      expect(index.border.locate(p)).toEqual(["border"]);
      const hit = st.index.nearest(p)[0]!;
      expect(hit.distanceCm).toBe(0);
      // Stations at the same place go to the lower id.
      expect(compareStableIds(hit.id, st.ids[i]!)).toBeLessThanOrEqual(0);
    }
  });

  test("point categories", () => {
    const keys = [...index.categories.keys()];
    expect(keys).toContain("museum");
    for (const set of index.categories.values()) {
      expect(set.count).toBe(bundle.stats.featureCounts[set.key]);
      expect(set.lon.length).toBe(set.count);
      if (set.count === 0) continue;
      const i = set.count - 1;
      const hit = set.index.nearest({ lon: set.lon[i]!, lat: set.lat[i]! })[0]!;
      expect(hit.distanceCm).toBe(0);
    }
  });

  test("the border distance of an outside point is positive", () => {
    const [minLon, minLat] = bundle.bbox;
    const outside = { lon: minLon / 1e6 - 0.05, lat: minLat / 1e6 - 0.05 };
    expect(index.border.locate(outside)).toEqual([]);
    const near = index.border.nearest(outside)!;
    expect(near.id).toBe("border");
    expect(near.distanceM).toBeGreaterThan(1000);
    expect(near.distanceM).toBeLessThan(20_000);
  });

  test("lines and patterns", () => {
    expect(index.lines.length).toBe(bundle.lines.id.length);
    expect(index.patterns.length).toBe(bundle.patterns.line.length);
    for (const p of index.patterns) {
      expect(p.stops.length).toBe(p.stations.length);
      expect(p.shape.length).toBeGreaterThanOrEqual(4);
      expect(index.lines[p.line]).toBeDefined();
    }
  });

  test("feature index accessors", () => {
    const fi = index.featureIndex;
    expect(fi.nearestLayers.length).toBeGreaterThan(0);
    for (const layer of fi.nearestLayers) {
      for (let s = 0; s < index.stations.count; s += 7) {
        const n = fi.nearest(layer, s);
        const col = bundle.featureIndex.nearest[layer]!;
        if (n === null) expect(col.feature[s]).toBe(-1);
        else {
          expect(n.distanceCm).toBe(col.dCm[s]);
          expect(n.featureId).toBe(bundle.strings[col.feature[s]!]);
        }
      }
    }
    for (const layer of fi.nearLayers) {
      let total = 0;
      for (let s = 0; s < index.stations.count; s++) {
        total += fi.near(layer as "landmass", s).length;
      }
      expect(total).toBe(
        bundle.featureIndex.near[layer as "landmass"]!.feature.length,
      );
    }
    expect(fi.elevationRadiiM.length).toBeGreaterThan(0);
    expect(fi.elevationCenterDm(0)).toBe(bundle.featureIndex.elev.centerDm[0]);
    expect(fi.minAbsElevationDm(0, 0)).toBeLessThanOrEqual(
      fi.maxAbsElevationDm(0, 0),
    );
    expect(() => fi.nearest("nope", 0)).toThrow(RangeError);
    expect(() => fi.nearest(fi.nearestLayers[0]!, 1e9)).toThrow(RangeError);
  });

  test("nearest station agrees with brute force", () => {
    const st = index.stations;
    const q = { lon: st.lon[0]! + 0.004, lat: st.lat[0]! - 0.003 };
    let best = Infinity;
    for (let i = 0; i < st.count; i++) {
      best = Math.min(
        best,
        Math.round(
          geodesicDistanceM(q, { lon: st.lon[i]!, lat: st.lat[i]! }) * 100,
        ),
      );
    }
    expect(st.index.nearest(q)[0]!.distanceCm).toBe(best);
  });
});
