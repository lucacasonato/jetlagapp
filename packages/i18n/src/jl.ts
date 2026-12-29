// The `:jl:*` functions (05 §15.2): durations, distances, speeds and date-times.
// `formatDuration`, `formatDistance` and `formatDatetime` are the plain
// functions for places that format a value outside a message (a timer
// display), so the output is identical.

import {
  lengthIn,
  type PairedLength,
  speedIn,
  type UnitSystem,
} from "@jetlag/rules";
import { balance } from "@jetlag/time";
import { isVal, unwrap, val } from "./functions.ts";
import { cached, localeDir } from "./intl.ts";
import {
  type ComputedLength,
  type DateTimeOperand,
  type DistanceOperand,
  type FormatContext,
  MsgError,
  type Options,
  type SpeedOperand,
  type Val,
} from "./types.ts";

function merged(base: Options | undefined, given: Options): Options {
  return { ...base, ...given };
}

function optionString<T extends string>(
  options: Options,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = options[name];
  if (raw === undefined) return fallback;
  const v = isVal(raw) ? String(raw.valueOf()) : String(raw);
  if (!(allowed as readonly string[]).includes(v)) {
    throw new MsgError(
      "bad-option",
      `Value ${v} is not valid for option ${name}`,
    );
  }
  return v as T;
}

// --- :jl:duration ---------------------------------------------------------

const DURATION_STYLES = ["long", "short", "narrow", "digital"] as const;
const DURATION_UNITS = ["hour", "minute", "second", "millisecond"] as const;

type DurationFormatLike = { format(d: object): string };
type DurationFormatCtor = new (
  locale: string,
  options: object,
) => DurationFormatLike;

/**
 * Rounds (half away from zero) and balances an exact duration, then formats it
 * with `Intl.DurationFormat`. `largestUnit` defaults to `hour` and
 * `smallestUnit` to `second`; a zero result shows `0` in the smallest unit.
 */
export function formatDuration(
  duration: Temporal.Duration,
  options: Options,
  c: FormatContext,
): string {
  const style = optionString(options, "style", DURATION_STYLES, "short");
  const largest = optionString(options, "largestUnit", DURATION_UNITS, "hour");
  const smallest = optionString(
    options,
    "smallestUnit",
    DURATION_UNITS,
    "second",
  );
  if (DURATION_UNITS.indexOf(largest) > DURATION_UNITS.indexOf(smallest)) {
    throw new MsgError(
      "bad-option",
      "largestUnit is smaller than smallestUnit",
    );
  }
  const d = balance(duration).round({
    largestUnit: largest,
    smallestUnit: smallest,
    roundingMode: "halfExpand",
  });
  const fields = {
    hours: d.hours,
    minutes: d.minutes,
    seconds: d.seconds,
    milliseconds: d.milliseconds,
  };
  const formatOptions: Record<string, unknown> = { style };
  let input: Record<string, number> = fields;
  if (style === "digital") {
    formatOptions["hoursDisplay"] = largest === "hour" ? "always" : "auto";
    if (smallest !== "second" && smallest !== "millisecond") {
      formatOptions["secondsDisplay"] = "auto";
    }
    if (smallest === "millisecond") formatOptions["fractionalDigits"] = 3;
  } else if (d.sign === 0) {
    const unit = `${smallest}s`;
    formatOptions[`${unit}Display`] = "always";
    input = { [unit]: 0 };
  }
  const DurationFormat =
    (Intl as unknown as { DurationFormat?: DurationFormatCtor }).DurationFormat;
  if (!DurationFormat) {
    throw new MsgError("function-error", "Intl.DurationFormat is missing");
  }
  return cached(
    "df",
    c.locale,
    formatOptions,
    () => new DurationFormat(c.locale, formatOptions),
  ).format(input);
}

export function jlDuration(
  c: FormatContext,
  operand: unknown,
  o: Options,
): Val {
  const { value, options: base } = unwrap(operand);
  const options = merged(base, o);
  const duration = typeof value === "string"
    ? Temporal.Duration.from(value)
    : value;
  if (!(duration instanceof Temporal.Duration)) {
    throw new MsgError("bad-operand", "Input is not a duration");
  }
  return val(
    "jl:duration",
    localeDir(c.locale),
    duration,
    () => formatDuration(duration, options, c),
    options,
  );
}

// --- :jl:distance ---------------------------------------------------------

const DISTANCE_DISPLAYS = ["fraction", "value", "long"] as const;

const INTL_UNIT = {
  ft: "foot",
  mi: "mile",
  in: "inch",
  m: "meter",
  km: "kilometer",
  cm: "centimeter",
} as const;
type LengthUnit = keyof typeof INTL_UNIT;

/**
 * Regions whose measurement system is US customary (CLDR `measurementSystem`
 * "US"): the United States, Liberia and Myanmar. Everywhere else, the United
 * Kingdom included, maps and areas are metric.
 */
const IMPERIAL_REGIONS = ["US", "LR", "MM"];

/**
 * The unit system a locale measures in, for a viewer with no preference and
 * no game. Give it the full locale of the device (`en-GB`, `de-CH`): a bare
 * language is read as its most likely region (`en` as `en-US`).
 */
export function localeUnits(locale: string): UnitSystem {
  let region: string | undefined;
  try {
    region = new Intl.Locale(locale).maximize().region;
  } catch {
    return "metric";
  }
  return region !== undefined && IMPERIAL_REGIONS.includes(region)
    ? "imperial"
    : "metric";
}

/**
 * The locale the device measures in: the first preferred language that names
 * a region, else the system's formatting locale (which carries the region the
 * device is set to), else the first language.
 */
export function measurementLocale(
  languages: readonly string[],
  system: string | undefined,
): string {
  const regional = languages.find((l) => {
    try {
      return new Intl.Locale(l).region !== undefined;
    } catch {
      return false;
    }
  });
  if (regional !== undefined) return regional;
  try {
    if (system !== undefined && new Intl.Locale(system).region !== undefined) {
      return system;
    }
  } catch {
    // Not a locale: the languages decide.
  }
  return languages[0] ?? system ?? "en";
}

/** An area in the unit a reader of that system expects. */
export type AreaUnit = "m2" | "ha" | "km2" | "acre" | "sqmi";

const SQUARE_METRES_PER_ACRE = 4_046.856_422_4;
const SQUARE_METRES_PER_SQ_MI = 2_589_988.110_336;

/**
 * An area in square metres, in the unit for its size: metric m² under a
 * hectare, ha under a square kilometre, km² above; imperial acres under a
 * square mile, sq mi above.
 */
export function areaIn(
  squareMetres: number,
  units: UnitSystem,
): { unit: AreaUnit; value: number } {
  const size = Math.abs(squareMetres);
  if (units === "metric") {
    if (size < 10_000) return { unit: "m2", value: squareMetres };
    if (size < 1_000_000) return { unit: "ha", value: squareMetres / 10_000 };
    return { unit: "km2", value: squareMetres / 1_000_000 };
  }
  if (size < SQUARE_METRES_PER_SQ_MI) {
    return { unit: "acre", value: squareMetres / SQUARE_METRES_PER_ACRE };
  }
  return { unit: "sqmi", value: squareMetres / SQUARE_METRES_PER_SQ_MI };
}

const FRACTIONS: ReadonlyArray<readonly [number, string]> = [
  [0.25, "¼"],
  [0.5, "½"],
  [0.75, "¾"],
];

const METRES_PER_MILE = 1609.344;
const METRES_PER_FOOT = 0.3048;

/** A computed distance in the game's unit system (02 §8). */
function fromMetres(
  metres: number,
  units: UnitSystem,
): { unit: LengthUnit; value: number } {
  if (units === "metric") {
    return Math.abs(metres) < 1000
      ? { unit: "m", value: Math.round(metres) }
      : { unit: "km", value: metres / 1000 };
  }
  return Math.abs(metres) < 0.1 * METRES_PER_MILE
    ? { unit: "ft", value: Math.round(metres / METRES_PER_FOOT / 10) * 10 }
    : { unit: "mi", value: metres / METRES_PER_MILE };
}

function pairedOrSingle(
  v: DistanceOperand,
  units: UnitSystem,
): { unit: LengthUnit; value: number } | undefined {
  if ("imperial" in v) return lengthIn(v as PairedLength, units);
  if ("unit" in v) return v;
  return undefined;
}

/**
 * Formats a length. A rules value (`PairedLength`) selects the member for
 * the unit system and is never converted. A `ComputedLength` (metres) is
 * converted to the unit system: imperial shows feet (rounded to 10) below
 * 0.1 mi and miles above; metric shows metres below 1 km.
 *
 * `display`: `fraction` (default) writes ¼, ½ and ¾ of a unit as the rulebook
 * does, `value` always writes decimals, `long` spells out the unit.
 */
export function formatDistance(
  distance: DistanceOperand,
  options: Options,
  c: FormatContext,
): string {
  const display = optionString(
    options,
    "display",
    DISTANCE_DISPLAYS,
    "fraction",
  );
  const units = c.units ?? localeUnits(c.locale);
  let length = pairedOrSingle(distance, units);
  let maxFraction = 2;
  if (length === undefined) {
    const metres = (distance as ComputedLength).metres;
    if (typeof metres !== "number" || !Number.isFinite(metres)) {
      throw new MsgError("bad-operand", "Input is not a distance");
    }
    length = fromMetres(metres, units);
    maxFraction = 1;
  }
  if (!(length.unit in INTL_UNIT)) {
    throw new MsgError("bad-operand", `Unknown unit ${String(length.unit)}`);
  }
  const unitOptions = {
    style: "unit",
    unit: INTL_UNIT[length.unit],
    unitDisplay: display === "long" ? "long" : "short",
    maximumFractionDigits: maxFraction,
  } as const;
  const nf = cached(
    "nf",
    c.locale,
    unitOptions,
    () => new Intl.NumberFormat(c.locale, unitOptions),
  );
  const fraction = display === "fraction" && length.unit in IMPERIAL_UNITS
    ? FRACTIONS.find(([f]) => Math.abs(length.value % 1) === f)
    : undefined;
  if (fraction === undefined) return nf.format(length.value);
  // Replace the numeric parts by the whole number and the fraction glyph.
  const sign = length.value < 0 ? -1 : 1;
  const whole = Math.trunc(Math.abs(length.value));
  const text = (whole > 0 ? wholeFormat(c.locale).format(sign * whole) : "") +
    fraction[1];
  let replaced = false;
  return nf.formatToParts(length.value).map((part) => {
    if (!NUMBER_PARTS.has(part.type)) return part.value;
    if (replaced) return "";
    replaced = true;
    return text;
  }).join("");
}

const IMPERIAL_UNITS = { ft: 1, mi: 1, in: 1 };
const NUMBER_PARTS = new Set([
  "integer",
  "group",
  "decimal",
  "fraction",
  "minusSign",
  "plusSign",
]);

function wholeFormat(locale: string): Intl.NumberFormat {
  const options = { maximumFractionDigits: 0 };
  return cached(
    "nf",
    locale,
    options,
    () => new Intl.NumberFormat(locale, options),
  );
}

export function jlDistance(
  c: FormatContext,
  operand: unknown,
  o: Options,
): Val {
  const { value, options: base } = unwrap(operand);
  const options = merged(base, o);
  if (typeof value !== "object" || value === null) {
    throw new MsgError("bad-operand", "Input is not a distance");
  }
  return val(
    "jl:distance",
    localeDir(c.locale),
    value,
    () => formatDistance(value as DistanceOperand, options, c),
    options,
  );
}

// --- :jl:speed ------------------------------------------------------------

const SPEED_DISPLAYS = ["short", "long"] as const;

const INTL_SPEED_UNIT = {
  "mph": "mile-per-hour",
  "km/h": "kilometer-per-hour",
} as const;

/**
 * Formats a speed printed in both unit systems (`PairedSpeed`). The member
 * for the game's unit system is used and never converted. `display`: `short`
 * (default) writes `mph` and `km/h`, `long` spells the unit out.
 */
export function formatSpeed(
  speed: SpeedOperand,
  options: Options,
  c: FormatContext,
): string {
  const display = optionString(options, "display", SPEED_DISPLAYS, "short");
  const member = speedIn(speed, c.units ?? localeUnits(c.locale));
  const unit = INTL_SPEED_UNIT[member.unit as keyof typeof INTL_SPEED_UNIT] as
    | string
    | undefined;
  if (unit === undefined || typeof member.value !== "number") {
    throw new MsgError("bad-operand", "Input is not a speed");
  }
  const unitOptions = {
    style: "unit",
    unit,
    unitDisplay: display,
    maximumFractionDigits: 2,
  } as const;
  return cached(
    "nf",
    c.locale,
    unitOptions,
    () => new Intl.NumberFormat(c.locale, unitOptions),
  ).format(member.value);
}

export function jlSpeed(c: FormatContext, operand: unknown, o: Options): Val {
  const { value, options: base } = unwrap(operand);
  const options = merged(base, o);
  if (
    typeof value !== "object" || value === null ||
    !("imperial" in value) || !("metric" in value)
  ) {
    throw new MsgError("bad-operand", "Input is not a speed");
  }
  return val(
    "jl:speed",
    localeDir(c.locale),
    value,
    () => formatSpeed(value as SpeedOperand, options, c),
    options,
  );
}

// --- :jl:datetime ---------------------------------------------------------

const DATE_STYLES = ["full", "long", "medium", "short"] as const;
const ZONES = ["room", "device"] as const;

/**
 * Formats an instant or zoned date-time in the room's time zone (or the
 * device's, with `zone=device`; the device zone is also the fallback when
 * there is no room). A `PlainTime` has no zone and is formatted as is.
 * With neither style given the output is `dateStyle=medium timeStyle=short`
 * (`timeStyle=short` for a `PlainTime`).
 */
export function formatDatetime(
  value: DateTimeOperand,
  options: Options,
  c: FormatContext,
): string {
  const dateStyle = options["dateStyle"] === undefined
    ? undefined
    : optionString(options, "dateStyle", DATE_STYLES, "medium");
  const timeStyle = options["timeStyle"] === undefined
    ? undefined
    : optionString(options, "timeStyle", DATE_STYLES, "short");
  const zone = optionString(options, "zone", ZONES, "room");
  if (value instanceof Temporal.PlainTime) {
    return value.toLocaleString(c.locale, { timeStyle: timeStyle ?? "short" });
  }
  const zoneId = zone === "device"
    ? (c.deviceTimeZone ?? Temporal.Now.timeZoneId())
    : (c.timeZone ?? c.deviceTimeZone ?? Temporal.Now.timeZoneId());
  const zoned = value instanceof Temporal.Instant
    ? value.toZonedDateTimeISO(zoneId)
    : value.withTimeZone(zoneId);
  const styles = dateStyle === undefined && timeStyle === undefined
    ? { dateStyle: "medium", timeStyle: "short" } as const
    : { dateStyle, timeStyle };
  return zoned.toLocaleString(c.locale, styles);
}

export function jlDatetime(
  c: FormatContext,
  operand: unknown,
  o: Options,
): Val {
  const { value, options: base } = unwrap(operand);
  const options = merged(base, o);
  if (
    !(value instanceof Temporal.Instant ||
      value instanceof Temporal.ZonedDateTime ||
      value instanceof Temporal.PlainTime)
  ) {
    throw new MsgError("bad-operand", "Input is not a date-time");
  }
  return val(
    "jl:datetime",
    localeDir(c.locale),
    value,
    () => formatDatetime(value, options, c),
    options,
  );
}
