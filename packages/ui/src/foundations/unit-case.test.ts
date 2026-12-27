import { expect, test } from "vitest";
import { unitRuns } from "./unit-case.ts";

const units = (text: string) =>
  unitRuns(text).filter((r) => r.unit).map((r) => r.text);

test("a unit symbol after a number is its own run", () => {
  expect(unitRuns("Are you within 500 m of me?")).toEqual([
    { text: "Are you within 500 ", unit: false },
    { text: "m", unit: true },
    { text: " of me?", unit: false },
  ]);
});

test("metric and imperial symbols, with or without a space", () => {
  expect(units("1.5 km, 3km, 10\u00a0ft, ½ mi, 2\u202fyd")).toEqual([
    "km",
    "km",
    "ft",
    "mi",
    "yd",
  ]);
});

test("words that start like a unit are left alone", () => {
  expect(units("5 minutes in 2 mins, 3 more")).toEqual([]);
  expect(units("3 in a row")).toEqual([]);
});

test("text without units is one run", () => {
  expect(unitRuns("Radar")).toEqual([{ text: "Radar", unit: false }]);
  expect(unitRuns("")).toEqual([{ text: "", unit: false }]);
});
