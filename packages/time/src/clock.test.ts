import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { FakeClock, systemClock, toServerTime } from "./clock.ts";
import { durationArb, instantArb } from "./arbitraries.ts";

describe("FakeClock", () => {
  const start = Temporal.Instant.from("2026-12-22T18:11:00.000Z");

  test("stands still until moved", () => {
    const clock = new FakeClock(start);
    expect(clock.now().equals(start)).toBe(true);
    expect(clock.now().equals(start)).toBe(true);
  });

  test("advance and set", () => {
    const clock = new FakeClock(start);
    clock.advance(Temporal.Duration.from("PT5M"));
    expect(clock.now().toString()).toBe("2026-12-22T18:16:00Z");
    clock.set(start);
    expect(clock.now().equals(start)).toBe(true);
    clock.advance(Temporal.Duration.from("-PT1S"));
    expect(clock.now().toString()).toBe("2026-12-22T18:10:59Z");
  });

  test("property: advances add up", () => {
    fc.assert(
      fc.property(
        instantArb,
        fc.array(durationArb, { maxLength: 8 }),
        (t, ds) => {
          const clock = new FakeClock(t);
          let total = Temporal.Duration.from("PT0S");
          for (const dur of ds) {
            clock.advance(dur);
            total = total.add(dur);
          }
          expect(clock.now().equals(t.add(total))).toBe(true);
        },
      ),
    );
  });
});

describe("systemClock", () => {
  test("returns an Instant", () => {
    expect(systemClock.now()).toBeInstanceOf(Temporal.Instant);
  });
});

describe("toServerTime", () => {
  test("applies a signed offset", () => {
    const local = Temporal.Instant.from("2026-12-22T18:11:00.000Z");
    expect(toServerTime(local, Temporal.Duration.from("-PT0.84S")).toString())
      .toBe("2026-12-22T18:10:59.16Z");
    expect(toServerTime(local, Temporal.Duration.from("PT2S")).toString())
      .toBe("2026-12-22T18:11:02Z");
  });
});
