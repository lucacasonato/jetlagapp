import { expect, test } from "vitest";
import type { FormatContext } from "@jetlag/i18n";
import type { TimeZoneId } from "@jetlag/time";
import {
  formatBytes,
  formatCount,
  formatDistance,
  formatDuration,
  formatInstant,
  formatRelativeTime,
  formatZoned,
} from "./formatters.ts";

const ZURICH = "Europe/Zurich" as TimeZoneId;
const TOKYO = "Asia/Tokyo" as TimeZoneId;

const metric: FormatContext = {
  locale: "en",
  units: "metric",
  timeZone: ZURICH,
  deviceTimeZone: TOKYO,
};
const imperial: FormatContext = { ...metric, units: "imperial" };

const instant = Temporal.Instant.from("2026-06-13T07:00:00Z");

test("durations are rounded and written by Intl.DurationFormat", () => {
  const d = Temporal.Duration.from("PT1H4M12S");
  expect(formatDuration(metric, d, { style: "digital" })).toBe("1:04:12");
  expect(formatDuration(metric, d, { style: "long" })).toContain("1 hour");
  expect(
    formatDuration(metric, Temporal.Duration.from("PT4M29S"), {
      largestUnit: "minute",
      smallestUnit: "minute",
      style: "narrow",
    }),
  ).toBe("4m");
});

test("an instant shows the wall clock of the game time zone, not the device's", () => {
  expect(formatInstant(metric, instant, { timeStyle: "short" })).toMatch(
    /^9:00\s?AM$/,
  );
  expect(formatInstant(metric, instant, { timeStyle: "short", zone: "device" }))
    .toMatch(/^4:00\s?PM$/);
});

test("a zoned date-time is moved to the game time zone", () => {
  const tokyo = Temporal.ZonedDateTime.from(
    "2026-06-13T16:00:00+09:00[Asia/Tokyo]",
  );
  expect(formatZoned(metric, tokyo, { timeStyle: "short" })).toMatch(
    /^9:00\s?AM$/,
  );
});

test("outside a game the device time zone applies", () => {
  const outside: FormatContext = { locale: "en", deviceTimeZone: TOKYO };
  expect(formatInstant(outside, instant, { timeStyle: "short" })).toMatch(
    /^4:00\s?PM$/,
  );
});

test("a rules distance takes the paired value and is not converted (D8)", () => {
  const radar = {
    imperial: { unit: "mi", value: 0.25 },
    metric: { unit: "m", value: 500 },
  } as const;
  expect(formatDistance(metric, radar)).toBe("500 m");
  expect(formatDistance(imperial, radar)).toBe("¼ mi");
});

test("a computed distance in metres is converted to the game's units", () => {
  expect(formatDistance(metric, 3200)).toBe("3.2 km");
  expect(formatDistance(imperial, 3200)).toBe("2 mi");
});

test("outside a game the locale picks the units", () => {
  expect(formatDistance({ locale: "en-US" }, 3200)).toBe("2 mi");
  expect(formatDistance({ locale: "de-DE" }, 3200)).toBe("3,2 km");
});

test("relative times pick the largest unit that fits", () => {
  expect(formatRelativeTime(metric, instant.add({ minutes: 5 }), instant)).toBe(
    "in 5 minutes",
  );
  expect(formatRelativeTime(metric, instant.subtract({ hours: 2 }), instant))
    .toBe("2 hours ago");
  expect(formatRelativeTime(metric, instant.add({ hours: 49 }), instant)).toBe(
    "in 2 days",
  );
  expect(formatRelativeTime(metric, instant, instant)).toBe("now");
  expect(
    formatRelativeTime(metric, instant.add({ seconds: 20 }), instant, {
      style: "short",
    }),
  ).toBe("in 20 sec.");
});

test("counts use the locale's digits and grouping", () => {
  expect(formatCount(metric, 1234567)).toBe("1,234,567");
  expect(formatCount({ locale: "de" }, 1234567)).toBe("1.234.567");
  expect(formatCount({ locale: "ar-EG" }, 12)).toBe("١٢");
});

test("bytes use decimal units", () => {
  expect(formatBytes(metric, 512)).toBe("512 byte");
  expect(formatBytes(metric, 2_500_000)).toBe("2.5 MB");
  expect(formatBytes(metric, 12_000_000_000)).toBe("12 GB");
});
