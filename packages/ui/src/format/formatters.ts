// Shared `Intl` formatting (04 §5.1). The output is a message parameter or
// the text of a number-only display, never a finished sentence. Distances and
// date-times go through `@jetlag/i18n`, so they read the same as inside a
// message. Inside a game the unit system and the time zone come from the
// `FormatContext` (built from `GameContext`); outside, the locale and the
// device zone apply.

import {
  type DistanceOperand,
  type FormatContext,
  formatDatetime,
  formatDistance as formatDistanceValue,
  formatDuration as formatDurationValue,
} from "@jetlag/i18n";

export type FormatStyle = "short" | "long" | "narrow";
export type DurationStyle = FormatStyle | "digital";
export type DurationUnit = "hour" | "minute" | "second" | "millisecond";
export type DateStyle = "full" | "long" | "medium" | "short";

/** A duration as `Intl.DurationFormat` writes it, rounded to `smallestUnit`. */
export function formatDuration(
  c: FormatContext,
  duration: Temporal.Duration,
  options: {
    readonly style?: DurationStyle;
    readonly largestUnit?: DurationUnit;
    readonly smallestUnit?: DurationUnit;
  } = {},
): string {
  return formatDurationValue(duration, options, c);
}

/**
 * An instant on the wall clock of the room's zone (`zone: "room"`, the
 * default) or of the device (`zone: "device"`).
 */
export function formatInstant(
  c: FormatContext,
  instant: Temporal.Instant,
  options: {
    readonly dateStyle?: DateStyle;
    readonly timeStyle?: DateStyle;
    readonly zone?: "room" | "device";
  } = {},
): string {
  return formatDatetime(instant, options, c);
}

/** A zoned date-time, shown in the room's zone or the device's. */
export function formatZoned(
  c: FormatContext,
  zoned: Temporal.ZonedDateTime,
  options: {
    readonly dateStyle?: DateStyle;
    readonly timeStyle?: DateStyle;
    readonly zone?: "room" | "device";
  } = {},
): string {
  return formatDatetime(zoned, options, c);
}

/** The viewer's own zone: the device's, whatever the room's zone is. */
export function viewerTimeZone(c: FormatContext): string {
  return c.deviceTimeZone ?? Temporal.Now.timeZoneId();
}

/**
 * A calendar day with its weekday, as the locale writes it: "Sat, Dec 27" in
 * `en`, "Sat 27 Dec" in `en-GB`. `year: true` adds the year.
 */
export function formatDay(
  c: FormatContext,
  date: Temporal.PlainDate,
  options: { readonly year?: boolean } = {},
): string {
  return date.toLocaleString(c.locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(options.year === true ? { year: "numeric" } : {}),
  });
}

/**
 * A length. A rules value (`PairedLength`) takes the member for the game's
 * unit system and is not converted (D8). A computed length is given in
 * metres and converted.
 */
export function formatDistance(
  c: FormatContext,
  distance: DistanceOperand | number,
  options: { readonly display?: "fraction" | "value" | "long" } = {},
): string {
  const operand = typeof distance === "number"
    ? { metres: distance }
    : distance;
  return formatDistanceValue(operand, options, c);
}

const RELATIVE_STEPS = [
  { unit: "day", seconds: 86_400 },
  { unit: "hour", seconds: 3_600 },
  { unit: "minute", seconds: 60 },
  { unit: "second", seconds: 1 },
] as const satisfies readonly {
  unit: Intl.RelativeTimeFormatUnit;
  seconds: number;
}[];

/**
 * How far `target` is from `now`: "in 5 minutes", "2 hours ago". Picks the
 * largest unit that fits (days, hours, minutes, seconds) and rounds toward
 * zero.
 */
export function formatRelativeTime(
  c: FormatContext,
  target: Temporal.Instant,
  now: Temporal.Instant,
  options: {
    readonly style?: FormatStyle;
    readonly numeric?: "always" | "auto";
  } = {},
): string {
  const seconds = Math.trunc(target.since(now).total("seconds"));
  const step = RELATIVE_STEPS.find((s) => Math.abs(seconds) >= s.seconds) ??
    RELATIVE_STEPS[RELATIVE_STEPS.length - 1]!;
  const formatter = new Intl.RelativeTimeFormat(c.locale, {
    style: options.style ?? "long",
    numeric: options.numeric ?? "auto",
  });
  // `-0` would read "0 seconds ago". Zero means now.
  const value = Math.trunc(seconds / step.seconds) + 0;
  return formatter.format(value, step.unit);
}

/** A whole number or a decimal with the locale's digits and grouping. */
export function formatCount(
  c: FormatContext,
  value: number | bigint,
  options: {
    readonly notation?: "standard" | "compact";
    readonly maximumFractionDigits?: number;
  } = {},
): string {
  return new Intl.NumberFormat(c.locale, options).format(value);
}

const BYTE_UNITS = [
  "byte",
  "kilobyte",
  "megabyte",
  "gigabyte",
  "terabyte",
] as const;

/** A size in bytes, in the largest decimal unit under 1000 (1 MB = 10^6 B). */
export function formatBytes(
  c: FormatContext,
  bytes: number,
  options: { readonly unitDisplay?: FormatStyle } = {},
): string {
  let value = bytes;
  let index = 0;
  while (Math.abs(value) >= 1000 && index < BYTE_UNITS.length - 1) {
    value /= 1000;
    index++;
  }
  return new Intl.NumberFormat(c.locale, {
    style: "unit",
    unit: BYTE_UNITS[index]!,
    unitDisplay: options.unitDisplay ?? "short",
    maximumFractionDigits: index === 0 ? 0 : value < 10 ? 1 : 0,
  }).format(value);
}
