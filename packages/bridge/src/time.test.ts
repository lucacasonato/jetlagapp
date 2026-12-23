import { expect, test } from "vitest";
import {
  DurationString,
  durationToTimerDelay,
  epochMsToInstant,
  InstantString,
  msToDuration,
  ZonedDateTimeString,
} from "./time.ts";

test("epochMsToInstant matches known instants", () => {
  expect(epochMsToInstant(0)).toBe("1970-01-01T00:00:00.000Z");
  expect(epochMsToInstant(951_782_400_000)).toBe("2000-02-29T00:00:00.000Z");
  expect(epochMsToInstant(1_782_144_660_123)).toBe("2026-06-22T16:11:00.123Z");
  expect(epochMsToInstant(-1)).toBe("1969-12-31T23:59:59.999Z");
  expect(epochMsToInstant(4_102_444_800_000)).toBe("2100-01-01T00:00:00.000Z");
});

test("epochMsToInstant output satisfies the wire schema", () => {
  for (const ms of [0, 1, 999, 86_399_999, 1_800_000_000_000]) {
    expect(InstantString.safeParse(epochMsToInstant(ms)).success).toBe(true);
  }
});

test("msToDuration balances to hours and matches the schema", () => {
  expect(msToDuration(0)).toBe("PT0S");
  expect(msToDuration(500)).toBe("PT0.5S");
  expect(msToDuration(300_000)).toBe("PT5M");
  expect(msToDuration(7_800_000)).toBe("PT2H10M");
  expect(msToDuration(90_061_001)).toBe("PT25H1M1.001S");
  for (const ms of [0, 500, 300_000, 7_800_000, 90_061_001]) {
    expect(DurationString.safeParse(msToDuration(ms)).success).toBe(true);
  }
});

test("durationToTimerDelay parses exact units", () => {
  expect(durationToTimerDelay("PT5M" as DurationString)).toBe(300_000);
  expect(durationToTimerDelay("PT2H10M0.5S" as DurationString)).toBe(
    7_800_500,
  );
});

test("duration schema rejects calendar units and empty durations", () => {
  for (const bad of ["P1D", "PT", "P1W", "5M", "PT-5M"]) {
    expect(DurationString.safeParse(bad).success).toBe(false);
  }
});

test("zoned date-time schema needs offset and zone", () => {
  expect(
    ZonedDateTimeString.safeParse("2026-12-23T09:00:00+01:00[Europe/Zurich]")
      .success,
  ).toBe(true);
  expect(ZonedDateTimeString.safeParse("2026-12-23T09:00:00Z").success).toBe(
    false,
  );
});
