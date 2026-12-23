import { describe, expect, test } from "vitest";
import {
  cm,
  FOUND_DISTANCE,
  ft,
  HIDING_SPOT_MAX_PATH_DISTANCE,
  HIDING_ZONE_RADIUS,
  inch,
  km,
  m,
  mi,
  SIZES,
} from "@jetlag/rules";
import {
  lengthToCm,
  lengthToCmExact,
  lengthToMetres,
  lengthToTenthMm,
  pairedToCm,
  pairedToMetres,
} from "./units.ts";

describe("exact lengths", () => {
  test("international units are exact metric lengths", () => {
    expect(lengthToMetres(ft(1))).toBe(0.3048);
    expect(lengthToMetres(inch(1))).toBe(0.0254);
    expect(lengthToMetres(mi(1))).toBe(1609.344);
    expect(lengthToMetres(km(1))).toBe(1000);
    expect(lengthToMetres(m(1))).toBe(1);
    expect(lengthToMetres(cm(1))).toBe(0.01);
  });

  test("fractions of a mile have no floating point noise", () => {
    expect(lengthToMetres(mi(0.25))).toBe(402.336);
    expect(lengthToMetres(mi(0.5))).toBe(804.672);
    expect(lengthToMetres(mi(15))).toBe(24140.16);
    // 10 * 0.3048 is 3.0480000000000005 in floating point.
    expect(lengthToMetres(ft(10))).toBe(3.048);
    expect(lengthToMetres(ft(5))).toBe(1.524);
  });

  test("tenths of a millimetre are integers", () => {
    expect(lengthToTenthMm(mi(0.25))).toBe(4_023_360);
    expect(lengthToTenthMm(ft(10))).toBe(30_480);
    expect(lengthToTenthMm(m(500))).toBe(5_000_000);
  });

  test("centimetres are rounded half up on the exact value", () => {
    expect(lengthToCm(mi(0.25))).toBe(40_234); // 40233.6
    expect(lengthToCm(mi(0.5))).toBe(80_467); // 80467.2
    expect(lengthToCm(ft(10))).toBe(305); // 304.8
    expect(lengthToCm(inch(1))).toBe(3); // 2.54
    expect(lengthToCm(cm(2.5))).toBe(3); // exact .5 rounds up
    expect(lengthToCm(m(500))).toBe(50_000);
  });
});

describe("exact centimetres", () => {
  test("are not rounded", () => {
    expect(lengthToCmExact(mi(0.25))).toBe(40_233.6);
    expect(lengthToCmExact(mi(0.5))).toBe(80_467.2);
    expect(lengthToCmExact(ft(10))).toBe(304.8);
    expect(lengthToCmExact(km(2))).toBe(200_000);
  });
});

describe("paired value sets from @jetlag/rules", () => {
  test("zone radius per size and unit system", () => {
    const expected = {
      S: { imperial: 402.336, metric: 500 },
      M: { imperial: 402.336, metric: 500 },
      L: { imperial: 804.672, metric: 1000 },
    };
    for (const size of SIZES) {
      const pair = HIDING_ZONE_RADIUS[size];
      expect(pairedToMetres(pair, "imperial")).toBe(expected[size].imperial);
      expect(pairedToMetres(pair, "metric")).toBe(expected[size].metric);
    }
  });

  test("the metric member is never derived from the imperial one", () => {
    const pair = HIDING_ZONE_RADIUS.S;
    expect(pairedToMetres(pair, "metric")).not.toBe(
      pairedToMetres(pair, "imperial"),
    );
    expect(pairedToCm(pair, "metric")).toBe(50_000);
    expect(pairedToCm(pair, "imperial")).toBe(40_234);
  });

  test("other paired constants", () => {
    expect(pairedToMetres(HIDING_SPOT_MAX_PATH_DISTANCE, "imperial")).toBe(
      3.048,
    );
    expect(pairedToMetres(HIDING_SPOT_MAX_PATH_DISTANCE, "metric")).toBe(3);
    expect(pairedToMetres(FOUND_DISTANCE, "imperial")).toBe(1.524);
  });
});
