import { describe, expect, test } from "vitest";
import {
  boxesAround,
  compareStableIds,
  geodesicDistanceCm,
  geodesicDistanceM,
  quantizeDeg,
  roundToCm,
  WGS84,
} from "./geodesic.ts";
import { lcg } from "./test-support/synthetic.ts";

describe("geodesicDistanceM", () => {
  test("matches the GeographicLib reference (Wellington to Salamanca)", () => {
    const d = geodesicDistanceM(
      { lon: 174.81, lat: -41.32 },
      { lon: -5.5, lat: 40.96 },
    );
    expect(d).toBeCloseTo(19959679.26735382, 6);
  });

  test("one degree of longitude on the equator is a * pi / 180", () => {
    const d = geodesicDistanceM({ lon: 0, lat: 0 }, { lon: 1, lat: 0 });
    expect(d).toBeCloseTo(111319.49079327357, 6);
  });

  test("pole to pole is half a meridian", () => {
    const d = geodesicDistanceM({ lon: 0, lat: 90 }, { lon: 0, lat: -90 });
    expect(d).toBeCloseTo(20003931.4586, 3);
  });

  test("is symmetric and zero for equal points", () => {
    const a = { lon: 8.5417, lat: 47.3769 };
    const b = { lon: 7.4474, lat: 46.948 };
    expect(geodesicDistanceM(a, b)).toBe(geodesicDistanceM(b, a));
    expect(geodesicDistanceM(a, a)).toBe(0);
  });

  test("works across the antimeridian", () => {
    const d = geodesicDistanceM({ lon: 179.9, lat: 0 }, {
      lon: -179.9,
      lat: 0,
    });
    expect(d).toBeCloseTo(0.2 * 111319.49079327357, 4);
  });

  test("quantizes inputs to 1e-7 degrees", () => {
    const o = { lon: 10, lat: 50 };
    expect(geodesicDistanceM(o, { lon: 10.00000004, lat: 50 })).toBe(0);
    expect(geodesicDistanceM(o, { lon: 10.00000006, lat: 50 })).toBe(
      geodesicDistanceM(o, { lon: 10.0000001, lat: 50 }),
    );
    expect(quantizeDeg(-0.00000001)).toBe(0);
    expect(Object.is(quantizeDeg(-0.00000001), 0)).toBe(true);
  });

  test("rejects invalid coordinates", () => {
    const ok = { lon: 0, lat: 0 };
    expect(() => geodesicDistanceM(ok, { lon: 0, lat: 91 })).toThrow(
      RangeError,
    );
    expect(() => geodesicDistanceM(ok, { lon: NaN, lat: 0 })).toThrow(
      RangeError,
    );
  });
});

describe("centimetres", () => {
  test("rounds half up", () => {
    expect(roundToCm(402.336)).toBe(40_234);
    expect(roundToCm(0.004)).toBe(0);
    expect(roundToCm(0.005)).toBe(1);
    expect(geodesicDistanceCm({ lon: 0, lat: 0 }, { lon: 0, lat: 0 })).toBe(0);
  });
});

describe("compareStableIds", () => {
  test("orders ASCII bytewise", () => {
    expect(compareStableIds("a", "b")).toBeLessThan(0);
    expect(compareStableIds("st_10", "st_9")).toBeLessThan(0);
    expect(compareStableIds("st_1", "st_10")).toBeLessThan(0);
    expect(compareStableIds("x", "x")).toBe(0);
  });

  test("orders by UTF-8 bytes, not UTF-16 code units", () => {
    // U+10000 is a surrogate pair (0xD800 ...) but sorts after U+FFFF in UTF-8.
    expect(compareStableIds("\u{10000}", "￿")).toBeGreaterThan(0);
    const enc = new TextEncoder();
    const a = enc.encode("\u{10000}");
    const b = enc.encode("￿");
    expect(a[0]! > b[0]!).toBe(true);
  });
});

describe("boxesAround", () => {
  test("every point within the radius is inside a box", () => {
    const rand = lcg(7);
    const centres = [
      { lon: 8.5, lat: 47.4 },
      { lon: 179.95, lat: 10 },
      { lon: -179.95, lat: -33 },
      { lon: 20, lat: 78 },
      { lon: 0, lat: 89.7 },
      { lon: 139.7, lat: 35.7 },
    ];
    for (const c of centres) {
      for (const radius of [10, 500, 12_000, 150_000]) {
        const boxes = boxesAround(c, radius);
        for (let i = 0; i < 200; i++) {
          const d = rand() * radius;
          const p = WGS84.Direct(c.lat, c.lon, rand() * 360, d);
          let lon = p.lon2!;
          if (lon > 180) lon -= 360;
          if (lon < -180) lon += 360;
          const inside = boxes.some((b) =>
            lon >= b.minLon && lon <= b.maxLon && p.lat2! >= b.minLat &&
            p.lat2! <= b.maxLat
          );
          expect(inside).toBe(true);
        }
      }
    }
  });
});
