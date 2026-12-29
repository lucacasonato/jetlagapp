import { expect, test } from "vitest";
import type { PairedLength, PairedSpeed } from "@jetlag/rules";
import type { TimeZoneId } from "@jetlag/time";
import {
  areaIn,
  formatDatetime as formatDatetimeRaw,
  formatDistance,
  formatDuration,
  formatSpeed,
  localeUnits,
  measurementLocale,
} from "./jl.ts";
import { Out, pick, plain } from "./runtime.ts";
import { integer, string } from "./functions.ts";
import type { FormatContext } from "./types.ts";

const zone = (id: string) => id as TimeZoneId;
const EN: FormatContext = { locale: "en", units: "imperial" };
const METRIC: FormatContext = { locale: "en", units: "metric" };
const d = (s: string) => Temporal.Duration.from(s);
// Engines differ in the space before AM/PM (U+202F or a plain space).
const dt = (...args: Parameters<typeof formatDatetimeRaw>) =>
  formatDatetimeRaw(...args).replace(/[  ]/g, " ");

const radar: PairedLength = {
  imperial: { unit: "mi", value: 0.25 },
  metric: { unit: "m", value: 500 },
};

test(":jl:duration rounds and balances exact durations", () => {
  expect(formatDuration(d("PT5M"), { style: "narrow" }, EN)).toBe("5m");
  expect(formatDuration(d("PT90M"), { style: "long" }, EN)).toBe(
    "1 hour, 30 minutes",
  );
  expect(formatDuration(d("PT59.5S"), { style: "narrow" }, EN)).toBe("1m");
  expect(formatDuration(d("PT0S"), { style: "long" }, EN)).toBe("0 seconds");
  expect(
    formatDuration(d("PT0S"), { style: "long", smallestUnit: "minute" }, EN),
  ).toBe("0 minutes");
  expect(formatDuration(d("PT1H5M3S"), { style: "digital" }, EN)).toBe(
    "1:05:03",
  );
  expect(formatDuration(d("PT25H"), { style: "narrow" }, EN)).toBe("25h");
});

test(":jl:duration rejects calendar units and bad options", () => {
  expect(() => formatDuration(d("P1D"), {}, EN)).toThrow(RangeError);
  expect(() => formatDuration(d("PT1M"), { style: "huge" }, EN)).toThrow();
  expect(() =>
    formatDuration(
      d("PT1M"),
      { largestUnit: "second", smallestUnit: "hour" },
      EN,
    )
  ).toThrow();
});

test(":jl:distance picks the paired value and never converts", () => {
  expect(formatDistance(radar, {}, EN)).toBe("¼ mi");
  expect(formatDistance(radar, {}, METRIC)).toBe("500 m");
  const one: PairedLength = {
    imperial: { unit: "mi", value: 1 },
    metric: { unit: "km", value: 1.6 },
  };
  expect(formatDistance(one, {}, EN)).toBe("1 mi");
  expect(formatDistance(one, {}, METRIC)).toBe("1.6 km");
});

test(":jl:distance display options", () => {
  expect(formatDistance(radar, { display: "value" }, EN)).toBe("0.25 mi");
  expect(formatDistance(radar, { display: "long" }, EN)).toBe("0.25 miles");
  const mixed = { unit: "mi", value: 1.75 } as const;
  expect(formatDistance(mixed, {}, METRIC)).toBe("1¾ mi");
  expect(formatDistance(mixed, { display: "value" }, METRIC)).toBe("1.75 mi");
});

test(":jl:distance converts only computed distances", () => {
  expect(formatDistance({ metres: 85 }, {}, METRIC)).toBe("85 m");
  expect(formatDistance({ metres: 3200 }, {}, METRIC)).toBe("3.2 km");
  expect(formatDistance({ metres: 85 }, {}, EN)).toBe("280 ft");
  expect(formatDistance({ metres: 3200 }, {}, EN)).toBe("2 mi");
});

test(":jl:distance uses the locale's units outside a game", () => {
  expect(formatDistance({ metres: 3200 }, {}, { locale: "en-US" })).toBe(
    "2 mi",
  );
  expect(formatDistance({ metres: 3200 }, {}, { locale: "de" })).toBe("3,2 km");
});

test(":jl:speed picks the paired value and never converts", () => {
  const rail: PairedSpeed = {
    imperial: { unit: "mph", value: 155 },
    metric: { unit: "km/h", value: 250 },
  };
  expect(formatSpeed(rail, {}, EN)).toBe("155 mph");
  expect(formatSpeed(rail, {}, METRIC)).toBe("250 km/h");
  expect(formatSpeed(rail, { display: "long" }, EN)).toBe("155 miles per hour");
  expect(formatSpeed(rail, { display: "long" }, METRIC)).toBe(
    "250 kilometers per hour",
  );
  expect(formatSpeed(rail, {}, { locale: "en-US" })).toBe("155 mph");
  expect(formatSpeed(rail, {}, { locale: "de" })).toBe("250 km/h");
  expect(() => formatSpeed(rail, { display: "tiny" }, EN)).toThrow();
});

test(":jl:datetime formats in the room zone, not the device zone", () => {
  const ctx: FormatContext = {
    locale: "en",
    timeZone: zone("Europe/Zurich"),
    deviceTimeZone: zone("America/Los_Angeles"),
  };
  const at = Temporal.Instant.from("2026-12-23T08:00:00Z");
  const time = { timeStyle: "short" };
  expect(dt(at, time, ctx)).toBe("9:00 AM");
  expect(dt(at, { ...time, zone: "device" }, ctx)).toBe(
    "12:00 AM",
  );
  const zoned = Temporal.ZonedDateTime.from(
    "2026-12-23T09:00:00+01:00[Europe/Zurich]",
  );
  const tokyo: FormatContext = { ...ctx, timeZone: zone("Asia/Tokyo") };
  expect(dt(zoned, time, tokyo)).toBe("5:00 PM");
});

test(":jl:datetime handles DST edges in the room zone", () => {
  const ctx: FormatContext = { locale: "en", timeZone: zone("Europe/Zurich") };
  const before = Temporal.Instant.from("2026-03-29T00:59:59Z");
  const after = Temporal.Instant.from("2026-03-29T01:00:00Z");
  const time = { timeStyle: "short" };
  expect(dt(before, time, ctx)).toBe("1:59 AM");
  expect(dt(after, time, ctx)).toBe("3:00 AM");
});

test(":jl:datetime formats a plain time as is", () => {
  expect(
    dt(Temporal.PlainTime.from("09:05"), {}, { locale: "en" }),
  ).toBe("9:05 AM");
});

test("pick selects like MF2 .match", () => {
  const c: FormatContext = { locale: "en" };
  const n = (v: number) => integer(c, v, {});
  const variants = [["one"], ["0"], [null]];
  expect(pick([n(1)], variants, c)).toBe(0);
  expect(pick([n(0)], variants, c)).toBe(1);
  expect(pick([n(7)], variants, c)).toBe(2);
  expect(pick([string(c, "a"), n(1)], [["a", "one"], [null, null]], c)).toBe(0);
  expect(pick([string(c, "b"), n(1)], [["a", "one"], [null, null]], c)).toBe(1);
  expect(pick([n(7)], [["one"]], c)).toBe(-1);
});

test("Out isolates placeholders and falls back on errors", () => {
  const errors: unknown[] = [];
  const c: FormatContext = { locale: "en", onError: (e) => errors.push(e) };
  const o = new Out(c);
  o.t("a ");
  o.x(integer(c, 5, {}), "$n");
  o.t(" ");
  o.x(string(c, "x"), "$s");
  expect(plain(o.parts)).toBe("a 5 ⁨x⁩");
  const none = new Out({ locale: "en", bidiIsolation: "none" });
  none.x(string(c, "x"), "$s");
  expect(plain(none.parts)).toBe("x");
});

test("the default units come from the locale's measurement system", () => {
  // Imperial in the United States (and Liberia, Myanmar) only.
  expect(localeUnits("en-US")).toBe("imperial");
  expect(localeUnits("en-LR")).toBe("imperial");
  expect(localeUnits("my-MM")).toBe("imperial");
  for (const locale of ["en-GB", "en-AU", "en-IE", "de-DE", "it-IT", "fr-CH"]) {
    expect(localeUnits(locale), locale).toBe("metric");
  }
  // A bare language is its most likely region.
  expect(localeUnits("en")).toBe("imperial");
  expect(localeUnits("de")).toBe("metric");
  expect(localeUnits("not a locale")).toBe("metric");
});

test("the device's measurement locale is the first one with a region", () => {
  // The app's catalog locale is a bare `en`; the device says more.
  expect(measurementLocale(["en", "en-GB"], "en-US")).toBe("en-GB");
  expect(measurementLocale(["en"], "en-AU")).toBe("en-AU");
  expect(measurementLocale(["de-CH", "en-US"], "de-CH")).toBe("de-CH");
  expect(measurementLocale(["en"], "en")).toBe("en");
  expect(measurementLocale([], undefined)).toBe("en");
});

test("areas take the unit for their size", () => {
  expect(areaIn(5_000, "metric")).toEqual({ unit: "m2", value: 5_000 });
  expect(areaIn(250_000, "metric")).toEqual({ unit: "ha", value: 25 });
  expect(areaIn(10_000, "metric")).toEqual({ unit: "ha", value: 1 });
  expect(areaIn(129_000_000, "metric")).toEqual({ unit: "km2", value: 129 });
  expect(areaIn(1_000_000, "metric").unit).toBe("km2");
  const acres = areaIn(40_468.564_224, "imperial");
  expect(acres.unit).toBe("acre");
  expect(acres.value).toBeCloseTo(10);
  const square = areaIn(129_000_000, "imperial");
  expect(square.unit).toBe("sqmi");
  expect(square.value).toBeCloseTo(49.81, 2);
  expect(areaIn(2_589_988.110_336, "imperial").unit).toBe("sqmi");
});
