// Hours, minutes and seconds of a Temporal.Duration for DurationInput (04 §5.2).

export type DurationField = "h" | "m" | "s";

const SECONDS = { h: 3600, m: 60, s: 1 } as const;
const ORDER: readonly DurationField[] = ["h", "m", "s"];
const INTL_UNIT = { h: "hour", m: "minute", s: "second" } as const;

/** The seconds in a duration. Days count as 24 hours; larger units are not used. */
export function totalSeconds(duration: Temporal.Duration): number {
  return duration.days * 86400 + duration.hours * 3600 +
    duration.minutes * 60 + duration.seconds;
}

/**
 * Splits seconds over the fields that are shown. The largest shown field takes
 * everything above its size, so 90 minutes shown as minutes only stays 90.
 */
export function splitSeconds(
  total: number,
  fields: readonly DurationField[],
): Record<DurationField, number> {
  const shown = ORDER.filter((field) => fields.includes(field));
  const parts: Record<DurationField, number> = { h: 0, m: 0, s: 0 };
  let rest = Math.max(0, Math.round(total));
  for (const field of shown) {
    const size = SECONDS[field];
    parts[field] = Math.floor(rest / size);
    rest -= parts[field] * size;
  }
  return parts;
}

export function fromParts(
  parts: Readonly<Record<DurationField, number>>,
): Temporal.Duration {
  return Temporal.Duration.from({
    hours: parts.h,
    minutes: parts.m,
    seconds: parts.s,
  });
}

export function partsToSeconds(
  parts: Readonly<Record<DurationField, number>>,
): number {
  return parts.h * 3600 + parts.m * 60 + parts.s;
}

/** Keeps `total` between the bounds, given as durations. */
export function clampSeconds(
  total: number,
  min?: Temporal.Duration,
  max?: Temporal.Duration,
): number {
  let out = total;
  if (min !== undefined) out = Math.max(out, totalSeconds(min));
  if (max !== undefined) out = Math.min(out, totalSeconds(max));
  return out;
}

/** The largest value a field takes: only the leading field is unbounded. */
export function fieldMax(
  field: DurationField,
  fields: readonly DurationField[],
): number | undefined {
  const leading = ORDER.find((f) => fields.includes(f));
  return field === leading ? undefined : 59;
}

/** How far a wheel for the leading field goes when there is no `max`. */
const WHEEL_FALLBACK = { h: 99, m: 999, s: 999 } as const;

/**
 * The last number on a wheel. Fields after the first stop at 59. The leading
 * field goes up to `max` in its unit, or a fixed length, and always far enough
 * to show the current value.
 */
export function wheelMax(
  field: DurationField,
  fields: readonly DurationField[],
  current: number,
  max?: Temporal.Duration,
): number {
  const bounded = fieldMax(field, fields);
  if (bounded !== undefined) return bounded;
  const cap = max === undefined
    ? WHEEL_FALLBACK[field]
    : Math.floor(totalSeconds(max) / SECONDS[field]);
  return Math.max(cap, current);
}

/** The name of a unit in the locale, such as "hours" or "h". */
export function unitLabel(
  locale: string,
  field: DurationField,
  display: "long" | "narrow",
): string {
  const parts = new Intl.NumberFormat(locale, {
    style: "unit",
    unit: INTL_UNIT[field],
    unitDisplay: display,
  }).formatToParts(2);
  return parts.find((part) => part.type === "unit")?.value ?? INTL_UNIT[field];
}
