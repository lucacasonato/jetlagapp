import { describe, expect, test } from "vitest";
import {
  compareStableIds,
  geodesicDistanceM,
  type LonLat,
  roundToCm,
  WGS84,
} from "./geodesic.ts";
import { PointIndex, PolygonIndex, SegmentIndex } from "./indexes.ts";
import { distanceToPolylineM } from "./shapes.ts";
import { lcg } from "./test-support/synthetic.ts";

function scatter(
  rand: () => number,
  n: number,
  centre: LonLat,
  spanDeg: number,
): { ids: string[]; lon: number[]; lat: number[] } {
  const ids: string[] = [];
  const lon: number[] = [];
  const lat: number[] = [];
  for (let i = 0; i < n; i++) {
    ids.push(`p_${String(i).padStart(4, "0")}`);
    let x = centre.lon + (rand() - 0.5) * spanDeg;
    if (x > 180) x -= 360;
    if (x < -180) x += 360;
    lon.push(Math.round(x * 1e6) / 1e6);
    lat.push(
      Math.max(-89.9, Math.min(89.9, centre.lat + (rand() - 0.5) * spanDeg)),
    );
    lat[i] = Math.round(lat[i]! * 1e6) / 1e6;
  }
  return { ids, lon, lat };
}

const CENTRES: LonLat[] = [
  { lon: 8.5, lat: 47.4 },
  { lon: 139.7, lat: 35.7 },
  { lon: 179.97, lat: -17 },
  { lon: 25, lat: 78 },
  { lon: -70, lat: -0.5 },
];

describe("PointIndex", () => {
  test("nearest and within agree with brute force", () => {
    const rand = lcg(11);
    for (const c of CENTRES) {
      const pts = scatter(rand, 400, c, 0.6);
      const index = new PointIndex(pts.ids, pts.lon, pts.lat);
      const brute = (q: LonLat) =>
        pts.ids.map((id, i) => {
          const d = geodesicDistanceM(q, {
            lon: pts.lon[i]!,
            lat: pts.lat[i]!,
          });
          return { id, cm: roundToCm(d) };
        }).sort((a, b) => a.cm - b.cm || compareStableIds(a.id, b.id));
      for (let t = 0; t < 25; t++) {
        const q = {
          lon: c.lon + (rand() - 0.5) * 0.8,
          lat: Math.max(-89, Math.min(89, c.lat + (rand() - 0.5) * 0.8)),
        };
        const want = brute(q);
        expect(index.nearest(q, 1).map((h) => h.id)).toEqual([want[0]!.id]);
        const k5 = index.nearest(q, 5);
        expect(k5.map((h) => [h.id, h.distanceCm])).toEqual(
          want.slice(0, 5).map((w) => [w.id, w.cm]),
        );
        const r = 100 + rand() * 20_000;
        const maxCm = roundToCm(r);
        expect(index.within(q, r).map((h) => h.id)).toEqual(
          want.filter((w) => w.cm <= maxCm).map((w) => w.id),
        );
      }
    }
  });

  test("equal distances go to the lower stable id", () => {
    const index = new PointIndex(
      ["b", "a", "c"],
      [8.001, 8.001, 8.001],
      [47, 47, 47],
    );
    expect(index.nearest({ lon: 8, lat: 47 }, 3).map((h) => h.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    // Two points that round to the same centimetre.
    const near = new PointIndex(
      ["z", "a"],
      [8.001, 8.0010000001],
      [47, 47],
    );
    const hits = near.nearest({ lon: 8, lat: 47 }, 2);
    expect(hits[0]!.distanceCm).toBe(hits[1]!.distanceCm);
    expect(hits.map((h) => h.id)).toEqual(["a", "z"]);
  });

  test("empty index and k larger than the size", () => {
    const empty = new PointIndex([], [], []);
    expect(empty.nearest({ lon: 0, lat: 0 })).toEqual([]);
    expect(empty.within({ lon: 0, lat: 0 }, 1000)).toEqual([]);
    const two = new PointIndex(["a", "b"], [1, 2], [1, 2]);
    expect(two.nearest({ lon: 0, lat: 0 }, 10)).toHaveLength(2);
  });

  test("rejects columns of different lengths", () => {
    expect(() => new PointIndex(["a"], [1, 2], [1])).toThrow(RangeError);
  });
});

function randomLines(rand: () => number, c: LonLat, count: number) {
  const lines: { id: string; coords: number[]; closed?: boolean }[] = [];
  for (let i = 0; i < count; i++) {
    const coords: number[] = [];
    let lon = c.lon + (rand() - 0.5) * 0.3;
    let lat = c.lat + (rand() - 0.5) * 0.3;
    const n = 2 + Math.floor(rand() * 6);
    for (let j = 0; j < n; j++) {
      coords.push(Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6);
      lon += (rand() - 0.5) * 0.05;
      lat += (rand() - 0.5) * 0.05;
    }
    lines.push({
      id: `l_${String(i).padStart(3, "0")}`,
      coords,
      closed: i % 5 === 0,
    });
  }
  return lines;
}

describe("SegmentIndex", () => {
  test("nearest and within agree with brute force", () => {
    const rand = lcg(3);
    for (const c of [CENTRES[0]!, CENTRES[4]!, CENTRES[3]!]) {
      const lines = randomLines(rand, c, 60);
      const index = new SegmentIndex(lines);
      const brute = (q: LonLat) =>
        lines.map((l) => ({
          id: l.id,
          cm: roundToCm(distanceToPolylineM(q, l.coords, l.closed === true)),
        })).sort((a, b) => a.cm - b.cm || compareStableIds(a.id, b.id));
      for (let t = 0; t < 20; t++) {
        const q = {
          lon: c.lon + (rand() - 0.5) * 0.4,
          lat: c.lat + (rand() - 0.5) * 0.4,
        };
        const want = brute(q);
        const got = index.nearest(q)!;
        expect([got.id, got.distanceCm]).toEqual([want[0]!.id, want[0]!.cm]);
        const r = 500 + rand() * 15_000;
        const maxCm = roundToCm(r);
        expect(index.within(q, r).map((m) => [m.id, m.distanceCm])).toEqual(
          want.filter((w) => w.cm <= maxCm).map((w) => [w.id, w.cm]),
        );
      }
    }
  });

  test("returns the nearest point on the line", () => {
    const index = new SegmentIndex([{ id: "a", coords: [8, 47, 8.1, 47] }]);
    const hit = index.nearest({ lon: 8.05, lat: 47.001 })!;
    expect(hit.lon).toBeCloseTo(8.05, 4);
    expect(hit.lat).toBeCloseTo(47, 4);
    // The geodesic between two points on a parallel bows towards the pole.
    expect(hit.distanceM).toBeCloseTo(109.96, 1);
  });

  test("finds a point where a long geodesic bows outside its end point box", () => {
    // 38 km along the 70th parallel: the geodesic is about 77 m further north.
    const index = new SegmentIndex([{ id: "a", coords: [0, 70, 1, 70] }]);
    const mid = WGS84.InverseLine(70, 0, 70, 1).Position(19_000);
    const q = { lon: mid.lon2!, lat: mid.lat2! + 0.0002 };
    const hit = index.nearest(q)!;
    expect(hit.distanceM).toBeCloseTo(22.2, 0);
    expect(index.within(q, 30).map((m) => m.id)).toEqual(["a"]);
  });

  test("ties go to the lower stable id", () => {
    const index = new SegmentIndex([
      { id: "b", coords: [8, 47, 8.1, 47] },
      { id: "a", coords: [8, 47, 8.1, 47] },
    ]);
    expect(index.nearest({ lon: 8.05, lat: 47.01 })!.id).toBe("a");
  });

  test("empty index", () => {
    const index = new SegmentIndex([{ id: "a", coords: [8, 47] }]);
    expect(index.segmentCount).toBe(0);
    expect(index.nearest({ lon: 0, lat: 0 })).toBeNull();
    expect(index.within({ lon: 0, lat: 0 }, 1e6)).toEqual([]);
  });
});

describe("PolygonIndex", () => {
  const square = (lon: number, lat: number, size: number) => [
    lon,
    lat,
    lon + size,
    lat,
    lon + size,
    lat + size,
    lon,
    lat + size,
  ];

  const index = new PolygonIndex([
    // Two overlapping polygons, ids out of order on purpose.
    { id: "zone_b", polygons: [[square(8, 47, 0.1)]] },
    { id: "zone_a", polygons: [[square(8.05, 47.05, 0.1)]] },
    // A polygon with a hole.
    {
      id: "ring",
      polygons: [[square(9, 47, 0.2), square(9.05, 47.05, 0.1)]],
    },
    // A multipolygon.
    {
      id: "islands",
      polygons: [[square(10, 47, 0.05)], [square(10.2, 47, 0.05)]],
    },
  ]);

  test("locate returns every containing feature in stable id order", () => {
    expect(index.locate({ lon: 8.07, lat: 47.07 })).toEqual([
      "zone_a",
      "zone_b",
    ]);
    expect(index.locate({ lon: 8.02, lat: 47.02 })).toEqual(["zone_b"]);
    expect(index.locate({ lon: 8.3, lat: 47.3 })).toEqual([]);
    expect(index.locate({ lon: 10.22, lat: 47.02 })).toEqual(["islands"]);
    expect(index.locate({ lon: 10.1, lat: 47.02 })).toEqual([]);
  });

  test("holes are outside", () => {
    expect(index.locate({ lon: 9.1, lat: 47.1 })).toEqual([]);
    expect(index.locate({ lon: 9.02, lat: 47.1 })).toEqual(["ring"]);
  });

  test("nearest is 0 inside and the boundary distance outside", () => {
    expect(index.nearest({ lon: 8.07, lat: 47.07 })).toEqual({
      id: "zone_a",
      distanceM: 0,
    });
    // In the hole of `ring`: distance to the hole's edge.
    const inHole = index.nearest({ lon: 9.1, lat: 47.1 })!;
    expect(inHole.id).toBe("ring");
    // The west edge of the hole is the nearest one (about 3.8 km).
    expect(Math.abs(
      inHole.distanceM -
        geodesicDistanceM({ lon: 9.1, lat: 47.1 }, { lon: 9.05, lat: 47.1 }),
    )).toBeLessThan(1);
    // West of zone_b by 0.01 degrees of longitude.
    const west = index.nearest({ lon: 7.99, lat: 47.05 })!;
    expect(west.id).toBe("zone_b");
    expect(west.distanceM).toBeCloseTo(
      geodesicDistanceM({ lon: 7.99, lat: 47.05 }, { lon: 8, lat: 47.05 }),
      3,
    );
  });

  test("empty index", () => {
    const empty = new PolygonIndex([]);
    expect(empty.locate({ lon: 0, lat: 0 })).toEqual([]);
    expect(empty.nearest({ lon: 0, lat: 0 })).toBeNull();
  });
});
