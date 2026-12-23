import { describe, expect, test } from "vitest";
import {
  BASE_HAND_LIMIT,
  BETWEEN_RUN_PLANNING_MAX,
  FOUND_DISTANCE,
  HIDING_PERIOD,
  HIDING_SPOT_MAX_PATH_DISTANCE,
  HIDING_ZONE_RADIUS,
  MOVE_WINDOW,
  PHOTO_QUESTION_DEADLINE,
  QUESTION_CATEGORY_COUNT,
  RECOMMENDED_REST_PERIOD,
  STANDARD_QUESTION_DEADLINE,
} from "./constants.ts";
import { forSize, ft, lengthIn, m, mi, SIZES } from "./units.ts";
import type { DurationBySize } from "./units.ts";

const iso = (t: DurationBySize) => SIZES.map((s) => t[s].toString());

describe("size table (01 §0.2)", () => {
  test("durations", () => {
    expect(iso(HIDING_PERIOD)).toEqual(["PT30M", "PT1H", "PT3H"]);
    expect(iso(STANDARD_QUESTION_DEADLINE)).toEqual(["PT5M", "PT5M", "PT5M"]);
    expect(iso(PHOTO_QUESTION_DEADLINE)).toEqual(["PT10M", "PT10M", "PT20M"]);
    expect(iso(MOVE_WINDOW)).toEqual(["PT10M", "PT20M", "PT1H"]);
    expect(BETWEEN_RUN_PLANNING_MAX.toString()).toBe("PT10M");
    expect(RECOMMENDED_REST_PERIOD.toString()).toBe("PT10H");
  });

  test("counts", () => {
    expect(QUESTION_CATEGORY_COUNT).toEqual({ S: 5, M: 6, L: 6 });
    expect(BASE_HAND_LIMIT).toBe(6);
  });

  test("no duration has a calendar unit", () => {
    for (
      const d of [
        ...SIZES.map((s) => HIDING_PERIOD[s]),
        ...SIZES.map((s) => MOVE_WINDOW[s]),
        ...SIZES.map((s) => PHOTO_QUESTION_DEADLINE[s]),
        RECOMMENDED_REST_PERIOD,
      ]
    ) {
      expect(d.days + d.weeks + d.months + d.years).toBe(0);
    }
  });
});

describe("paired lengths are never converted", () => {
  test("hiding zone radius", () => {
    expect(HIDING_ZONE_RADIUS.S).toEqual({
      imperial: mi(0.25),
      metric: m(500),
    });
    expect(HIDING_ZONE_RADIUS.M).toEqual(HIDING_ZONE_RADIUS.S);
    expect(HIDING_ZONE_RADIUS.L.imperial).toEqual(mi(0.5));
    expect(HIDING_ZONE_RADIUS.L.metric).toEqual({ unit: "km", value: 1 });
  });

  test("lengthIn picks the member for the unit system", () => {
    const radius = forSize(HIDING_ZONE_RADIUS, "S");
    expect(lengthIn(radius, "metric")).toEqual(m(500));
    expect(lengthIn(radius, "imperial")).toEqual(mi(0.25));
  });

  test("path distance and found distance", () => {
    expect(HIDING_SPOT_MAX_PATH_DISTANCE).toEqual({
      imperial: ft(10),
      metric: m(3),
    });
    expect(FOUND_DISTANCE.imperial).toEqual(ft(5));
  });
});
