import { describe, expect, test } from "vitest";
import { geodesicDistanceM, type LonLat, WGS84 } from "./geodesic.ts";
import {
  distanceToPolylineM,
  distanceToSegmentM,
  nearestOnPolyline,
  nearestOnSegment,
  PreparedPolygon,
} from "./shapes.ts";
import { lcg } from "./test-support/synthetic.ts";

/** Reference: sample the geodesic densely, then golden-section the best cell. */
function referenceSegmentDistance(p: LonLat, a: LonLat, b: LonLat): number {
  const line = WGS84.InverseLine(a.lat, a.lon, b.lat, b.lon);
  const dist = (s: number) => {
    const q = line.Position(s);
    return WGS84.Inverse(q.lat2!, q.lon2!, p.lat, p.lon).s12!;
  };
  const steps = 2000;
  const h = line.s13 / steps;
  let best = Infinity;
  let bestI = 0;
  for (let i = 0; i <= steps; i++) {
    const d = dist(i * h);
    if (d < best) {
      best = d;
      bestI = i;
    }
  }
  let lo = Math.max(0, (bestI - 1) * h);
  let hi = Math.min(line.s13, (bestI + 1) * h);
  const phi = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 80; i++) {
    const m1 = hi - phi * (hi - lo);
    const m2 = lo + phi * (hi - lo);
    if (dist(m1) < dist(m2)) hi = m2;
    else lo = m1;
  }
  return Math.min(best, dist((lo + hi) / 2));
}

describe("distanceToSegmentM", () => {
  test("perpendicular foot on the equator", () => {
    const d = distanceToSegmentM(
      { lon: 0.5, lat: 0.01 },
      { lon: 0, lat: 0 },
      { lon: 1, lat: 0 },
    );
    expect(d).toBeCloseTo(
      geodesicDistanceM({ lon: 0.5, lat: 0.01 }, {
        lon: 0.5,
        lat: 0,
      }),
      4,
    );
  });

  test("clamps to the end points", () => {
    const a = { lon: 8, lat: 47 };
    const b = { lon: 8.1, lat: 47 };
    const p = { lon: 8.2, lat: 47.01 };
    expect(distanceToSegmentM(p, a, b)).toBeCloseTo(
      geodesicDistanceM(p, b),
      5,
    );
    const hit = nearestOnSegment({ lon: 7.9, lat: 46.99 }, a, b);
    expect(hit.lon).toBe(8);
    expect(hit.lat).toBe(47);
  });

  test("a point on the segment is at distance ~0", () => {
    const a = { lon: 8, lat: 47 };
    const b = { lon: 8.2, lat: 47.1 };
    const mid = WGS84.InverseLine(47, 8, 47.1, 8.2).Position(11_000);
    const d = distanceToSegmentM({ lon: mid.lon2!, lat: mid.lat2! }, a, b);
    expect(d).toBeLessThan(0.001);
  });

  test("a zero-length segment is a point", () => {
    const a = { lon: 8, lat: 47 };
    const p = { lon: 8.01, lat: 47.01 };
    expect(distanceToSegmentM(p, a, a)).toBe(geodesicDistanceM(p, a));
  });

  test("agrees with a dense reference within 1 mm (segments up to 50 km)", () => {
    const rand = lcg(42);
    const origins: LonLat[] = [
      { lon: 8.5, lat: 47.4 },
      { lon: 139.7, lat: 35.7 },
      { lon: -122.4, lat: 37.8 },
      { lon: 18.9, lat: 69.6 },
      { lon: 179.9, lat: -16 },
      { lon: 30, lat: 0.3 },
    ];
    for (const o of origins) {
      for (let i = 0; i < 12; i++) {
        const len = 500 + rand() * 49_500;
        const az = rand() * 360;
        const e = WGS84.Direct(o.lat, o.lon, az, len);
        const a = { lon: o.lon, lat: o.lat };
        const b = { lon: e.lon2!, lat: e.lat2! };
        // Query point within a few km of the segment, on either side.
        const along = WGS84.Direct(o.lat, o.lon, az, rand() * len);
        const off = WGS84.Direct(
          along.lat2!,
          along.lon2!,
          az + (rand() < 0.5 ? 90 : -90),
          rand() * 8000,
        );
        const p = { lon: off.lon2!, lat: off.lat2! };
        const got = distanceToSegmentM(p, a, b);
        const want = referenceSegmentDistance(
          {
            lon: Math.round(p.lon * 1e7) / 1e7,
            lat: Math.round(p.lat * 1e7) / 1e7,
          },
          {
            lon: Math.round(a.lon * 1e7) / 1e7,
            lat: Math.round(a.lat * 1e7) / 1e7,
          },
          {
            lon: Math.round(b.lon * 1e7) / 1e7,
            lat: Math.round(b.lat * 1e7) / 1e7,
          },
        );
        expect(Math.abs(got - want)).toBeLessThan(0.001);
      }
    }
  });
});

describe("distanceToPolylineM", () => {
  const line = [8, 47, 8.05, 47.02, 8.1, 47, 8.15, 47.03];

  test("is the minimum over segments", () => {
    const p = { lon: 8.07, lat: 47.05 };
    let want = Infinity;
    for (let i = 0; i + 3 < line.length; i += 2) {
      want = Math.min(
        want,
        distanceToSegmentM(
          p,
          { lon: line[i]!, lat: line[i + 1]! },
          { lon: line[i + 2]!, lat: line[i + 3]! },
        ),
      );
    }
    expect(distanceToPolylineM(p, line)).toBeCloseTo(want, 6);
  });

  test("closed rings include the closing edge", () => {
    const ring = [0, 0, 0.01, 0, 0.01, 0.01];
    // (0.005, 0.005) lies on the closing edge from (0.01, 0.01) back to (0, 0).
    const p = { lon: 0.005, lat: 0.005 };
    expect(distanceToPolylineM(p, ring, false)).toBeGreaterThan(100);
    expect(distanceToPolylineM(p, ring, true)).toBeLessThan(0.01);
  });

  test("empty and single point lines", () => {
    const p = { lon: 1, lat: 1 };
    expect(nearestOnPolyline(p, [])).toBeNull();
    expect(distanceToPolylineM(p, [1, 1.001])).toBe(
      geodesicDistanceM(p, { lon: 1, lat: 1.001 }),
    );
  });
});

describe("PreparedPolygon", () => {
  // A square with a square hole, around (8, 47).
  const outer = [7.9, 46.9, 8.1, 46.9, 8.1, 47.1, 7.9, 47.1];
  const hole = [7.98, 46.98, 7.98, 47.02, 8.02, 47.02, 8.02, 46.98];

  test("handles holes", () => {
    const poly = new PreparedPolygon([outer, hole]);
    expect(poly.contains(7.95, 46.95)).toBe(true);
    expect(poly.contains(8, 47)).toBe(false);
    expect(poly.contains(8.2, 47)).toBe(false);
  });

  test("the edge index gives the same answers as the plain test", () => {
    // A star with many edges (above the index threshold).
    const star: number[] = [];
    const n = 200;
    for (let i = 0; i < n; i++) {
      const r = i % 2 === 0 ? 0.1 : 0.04;
      const t = (i / n) * 2 * Math.PI;
      star.push(8 + r * Math.cos(t), 47 + r * Math.sin(t));
    }
    const indexed = new PreparedPolygon([star]);
    expect(indexed.contains(8, 47)).toBe(true);
    // Reference even-odd test.
    const brute = (x: number, y: number) => {
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = star[2 * i]!;
        const yi = star[2 * i + 1]!;
        const xj = star[2 * j]!;
        const yj = star[2 * j + 1]!;
        if (
          (yi > y) !== (yj > y) && x < xi + (y - yi) * (xj - xi) / (yj - yi)
        ) {
          inside = !inside;
        }
      }
      return inside;
    };
    const rand = lcg(5);
    for (let i = 0; i < 3000; i++) {
      const x = 7.88 + rand() * 0.24;
      const y = 46.88 + rand() * 0.24;
      expect(indexed.contains(x, y)).toBe(brute(x, y));
    }
  });
});
