import { expect, test } from "vitest";
import {
  clampSeconds,
  fieldMax,
  fromParts,
  partsToSeconds,
  splitSeconds,
  totalSeconds,
  unitLabel,
  wheelMax,
} from "./duration.ts";

const d = (text: string) => Temporal.Duration.from(text);

test("seconds of a duration", () => {
  expect(totalSeconds(d("PT1H30M15S"))).toBe(5415);
  expect(totalSeconds(d("P1DT1H"))).toBe(90000);
});

test("the largest shown field takes the overflow", () => {
  expect(splitSeconds(5415, ["h", "m", "s"])).toEqual({ h: 1, m: 30, s: 15 });
  expect(splitSeconds(5415, ["h", "m"])).toEqual({ h: 1, m: 30, s: 0 });
  expect(splitSeconds(5400, ["m"])).toEqual({ h: 0, m: 90, s: 0 });
  expect(splitSeconds(-5, ["h", "m", "s"])).toEqual({ h: 0, m: 0, s: 0 });
});

test("parts make a duration and back", () => {
  const parts = { h: 2, m: 5, s: 0 };
  expect(fromParts(parts).toString()).toBe("PT2H5M");
  expect(partsToSeconds(parts)).toBe(7500);
});

test("bounds are durations", () => {
  expect(clampSeconds(30, d("PT1M"), d("PT10M"))).toBe(60);
  expect(clampSeconds(900, d("PT1M"), d("PT10M"))).toBe(600);
  expect(clampSeconds(300, undefined, undefined)).toBe(300);
});

test("only the leading field is unbounded", () => {
  expect(fieldMax("h", ["h", "m"])).toBeUndefined();
  expect(fieldMax("m", ["h", "m"])).toBe(59);
  expect(fieldMax("m", ["m", "s"])).toBeUndefined();
  expect(fieldMax("s", ["m", "s"])).toBe(59);
});

test("unit names follow the locale", () => {
  expect(unitLabel("en", "h", "long")).toBe("hours");
  expect(unitLabel("en", "m", "narrow")).toBe("m");
  expect(unitLabel("de", "s", "long")).toBe("Sekunden");
});

test("a wheel goes as far as the bound, or the value", () => {
  expect(wheelMax("m", ["h", "m"], 0)).toBe(59);
  expect(wheelMax("h", ["h", "m"], 1, d("PT8H"))).toBe(8);
  expect(wheelMax("h", ["h", "m"], 1)).toBe(99);
  expect(wheelMax("h", ["h", "m"], 120)).toBe(120);
  expect(wheelMax("m", ["m"], 5, d("PT3H"))).toBe(180);
});
