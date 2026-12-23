import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  balance,
  clampNonNegative,
  hours,
  isExactDuration,
  MAX_TIMER_DELAY,
  milliseconds,
  minutes,
  scale,
  seconds,
  toTimerDelay,
  ZERO,
} from "./duration.ts";
import { durationArb } from "./arbitraries.ts";

const d = (s: string) => Temporal.Duration.from(s);
const same = (a: Temporal.Duration, b: Temporal.Duration) =>
  Temporal.Duration.compare(a, b) === 0;

describe("builders", () => {
  test("balance to hours", () => {
    expect(minutes(130).toString()).toBe("PT2H10M");
    expect(seconds(3600).toString()).toBe("PT1H");
    expect(hours(24).toString()).toBe("PT24H");
    expect(milliseconds(1500).toString()).toBe("PT1.5S");
  });

  test("balance rejects calendar units", () => {
    expect(() => balance(d("P1D"))).toThrow(RangeError);
    expect(isExactDuration(d("P1D"))).toBe(false);
    expect(isExactDuration(d("PT24H"))).toBe(true);
  });
});

describe("clampNonNegative", () => {
  test("clamps negatives to zero", () => {
    expect(clampNonNegative(d("-PT5S"))).toBe(ZERO);
    expect(clampNonNegative(d("PT5S")).toString()).toBe("PT5S");
    expect(clampNonNegative(ZERO)).toBe(ZERO);
  });
});

describe("scale", () => {
  test.each([
    ["PT10M", 1.5, "PT15M"],
    ["PT1H", 2, "PT2H"],
    ["PT1H", 0, "PT0S"],
    ["PT1H", 0.25, "PT15M"],
    ["PT1.4S", 1, "PT1S"],
    ["PT1.5S", 1, "PT2S"],
    ["PT0.5S", 1, "PT1S"],
    ["PT0.4S", 1, "PT0S"],
    ["PT3S", 0.5, "PT2S"],
  ])("%s x %s = %s", (input, factor, expected) => {
    expect(scale(d(input), factor).toString()).toBe(expected);
  });

  test("rejects a factor that is not finite", () => {
    expect(() => scale(d("PT1S"), Number.NaN)).toThrow(RangeError);
    expect(() => scale(d("PT1S"), Number.POSITIVE_INFINITY)).toThrow(
      RangeError,
    );
  });

  test("property: whole seconds, no calendar units, identity at 1", () => {
    fc.assert(fc.property(
      durationArb,
      fc.double({ min: 0, max: 10, noNaN: true }),
      (dur, factor) => {
        const r = scale(dur, factor);
        expect(isExactDuration(r)).toBe(true);
        expect(r.milliseconds + r.microseconds + r.nanoseconds).toBe(0);
        expect(r.days).toBe(0);
        const wholeSeconds = dur.round({
          smallestUnit: "second",
          roundingMode: "halfExpand",
        });
        expect(same(scale(dur, 1), wholeSeconds)).toBe(true);
      },
    ));
  });

  test("property: scaling by 0 gives zero, by 2 adds twice (whole seconds)", () => {
    fc.assert(fc.property(durationArb, (dur) => {
      expect(same(scale(dur, 0), ZERO)).toBe(true);
      const whole = scale(dur, 1);
      expect(same(scale(whole, 2), whole.add(whole))).toBe(true);
    }));
  });
});

describe("toTimerDelay", () => {
  test("rounds up and never goes negative", () => {
    expect(toTimerDelay(d("PT5S"))).toBe(5000);
    expect(toTimerDelay(d("PT0.0001S"))).toBe(1);
    expect(toTimerDelay(d("-PT5S"))).toBe(0);
    expect(toTimerDelay(ZERO)).toBe(0);
  });

  test("clamps to the maximum", () => {
    expect(toTimerDelay(d("PT100H"))).toBe(6 * 3600 * 1000);
    expect(toTimerDelay(MAX_TIMER_DELAY)).toBe(6 * 3600 * 1000);
  });
});

describe("arithmetic never introduces calendar units", () => {
  test("property: add, subtract and round stay exact", () => {
    fc.assert(fc.property(durationArb, durationArb, (a, b) => {
      for (
        const r of [
          a.add(b),
          a.subtract(b),
          a.add(b).round({ largestUnit: "hour" }),
          scale(a, 1.5),
        ]
      ) {
        expect(isExactDuration(r)).toBe(true);
      }
    }));
  });

  test("property: differences between instants stay exact", () => {
    fc.assert(fc.property(durationArb, durationArb, (a, b) => {
      const t0 = Temporal.Instant.from("2026-12-22T18:11:00.123Z");
      const t1 = t0.add(a).add(b);
      const diff = t0.until(t1, { largestUnit: "hour" });
      expect(isExactDuration(diff)).toBe(true);
      expect(same(diff, a.add(b))).toBe(true);
    }));
  });
});
