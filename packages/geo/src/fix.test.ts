import { describe, expect, test } from "vitest";
import {
  Fix,
  FIX_MAX_ACCURACY,
  FIX_MAX_AGE,
  fixUsability,
  isFixUsable,
} from "./fix.ts";

const at = Temporal.Instant.from("2026-12-22T18:11:00.000Z");

function fix(overrides: Partial<Fix> = {}): Fix {
  return {
    lat: 47.3769,
    lon: 8.5417,
    accuracyM: 12,
    fixAt: at,
    ...overrides,
  };
}

describe("canonical constants (02 §4.2.1)", () => {
  test("values", () => {
    expect(FIX_MAX_AGE.toString()).toBe("PT1M");
    expect(Temporal.Duration.compare(FIX_MAX_AGE, { seconds: 60 })).toBe(0);
    expect(FIX_MAX_ACCURACY).toEqual({ unit: "m", value: 50 });
  });
});

describe("fixUsability", () => {
  test("a fresh accurate fix is usable", () => {
    expect(fixUsability(fix(), at)).toEqual({ usable: true });
    expect(isFixUsable(fix(), at.add({ seconds: 5 }))).toBe(true);
  });

  test("age limit is inclusive at 60 s", () => {
    expect(isFixUsable(fix(), at.add({ seconds: 60 }))).toBe(true);
    expect(fixUsability(fix(), at.add({ milliseconds: 60_001 }))).toEqual({
      usable: false,
      reason: "stale",
    });
    expect(isFixUsable(fix(), at.add({ minutes: 6 }))).toBe(false);
  });

  test("accuracy limit is inclusive at 50 m", () => {
    expect(isFixUsable(fix({ accuracyM: 50 }), at)).toBe(true);
    expect(fixUsability(fix({ accuracyM: 50.01 }), at)).toEqual({
      usable: false,
      reason: "inaccurate",
    });
  });

  test("the first failing rule is reported", () => {
    const both = fix({ accuracyM: 80 });
    expect(fixUsability(both, at.add({ minutes: 2 }))).toEqual({
      usable: false,
      reason: "stale",
    });
  });

  test("a fix from slightly in the future is not older than the limit", () => {
    expect(isFixUsable(fix(), at.subtract({ seconds: 3 }))).toBe(true);
  });

  test("invalid numbers are unusable", () => {
    for (
      const bad of [
        fix({ accuracyM: NaN }),
        fix({ accuracyM: -1 }),
        fix({ lat: 91 }),
        fix({ lon: Infinity }),
      ]
    ) {
      expect(fixUsability(bad, at)).toEqual({
        usable: false,
        reason: "invalid",
      });
    }
  });
});

describe("Fix schema", () => {
  test("decodes the intent shape", () => {
    const parsed = Fix.parse({
      lat: 47.3769,
      lon: 8.5417,
      accuracyM: 12,
      fixAt: "2026-12-22T18:11:00.000Z",
    });
    expect(parsed.fixAt.equals(at)).toBe(true);
    expect(() => Fix.parse({ ...parsed, lat: 100, fixAt: "x" })).toThrow();
  });
});
