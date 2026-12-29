import { expect, test } from "vitest";
import { metresPerPixel, scaleBar, scaleMetres } from "./scale-bar.ts";

test("a pixel covers less ground the closer you zoom, and more at the poles", () => {
  expect(metresPerPixel(0, 0)).toBeCloseTo(78271.5, 0);
  expect(metresPerPixel(0, 1)).toBeCloseTo(metresPerPixel(0, 0) / 2, 6);
  expect(metresPerPixel(60, 10)).toBeCloseTo(metresPerPixel(0, 10) / 2, 3);
});

test("the metric bar is the longest round step that fits", () => {
  // Monaco, zoom 15: about 1.7 m per pixel.
  const bar = scaleBar(metresPerPixel(43.73, 15), "metric");
  expect(bar.length).toEqual({ unit: "m", value: 100 });
  expect(bar.width).toBeLessThanOrEqual(96);
  expect(bar.width).toBeGreaterThan(48);
});

test("the steps are 1, 2, 5 and cross into kilometres at 1 km", () => {
  const lengths = [0.5, 1, 2, 4, 10, 25, 60, 200, 700, 5000, 20_000].map(
    (mpp) => {
      const { length } = scaleBar(mpp, "metric", 100);
      return `${length.value}${length.unit}`;
    },
  );
  expect(lengths).toEqual([
    "50m",
    "100m",
    "200m",
    "200m",
    "1km",
    "2km",
    "5km",
    "20km",
    "50km",
    "500km",
    "2000km",
  ]);
});

test("the imperial bar uses feet below half a mile and miles above", () => {
  const at = (mpp: number) => scaleBar(mpp, "imperial", 100).length;
  expect(at(1)).toEqual({ unit: "ft", value: 200 });
  expect(at(10)).toEqual({ unit: "mi", value: 0.5 });
  expect(at(20)).toEqual({ unit: "mi", value: 1 });
  expect(at(100)).toEqual({ unit: "mi", value: 5 });
});

test("the bar is never wider than its room, and its width is its length on the ground", () => {
  for (const units of ["metric", "imperial"] as const) {
    for (let zoom = 0; zoom <= 20; zoom += 0.37) {
      for (const lat of [0, 43.7, 60, 80]) {
        const mpp = metresPerPixel(lat, zoom);
        const bar = scaleBar(mpp, units);
        expect(bar.width).toBeLessThanOrEqual(96);
        expect(Math.abs(scaleMetres(bar.length) / mpp - bar.width))
          .toBeLessThan(1);
      }
    }
  }
});
