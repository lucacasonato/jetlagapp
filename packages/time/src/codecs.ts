// Zod codecs for the wire format (05 §2.6.2). Decoded values are Temporal
// objects; encoded values are the canonical strings. Errors carry a code in
// `params.code` so the API layer can map them to RFC 9457 problems.
//
// The Temporal classes are read from the global at call time, not at import,
// so these schemas can be built before the polyfill loads.
import { z } from "zod";
import { balance, isExactDuration } from "./duration.ts";

export type TimeZoneId = string & { readonly __brand: "TimeZoneId" };

const INSTANT_OUT = z.custom<Temporal.Instant>(
  (v) => v instanceof Temporal.Instant,
  "time.expected_instant",
);

const DURATION_OUT = z.custom<Temporal.Duration>(
  (v) => v instanceof Temporal.Duration && isExactDuration(v),
  "time.expected_exact_duration",
);

const ZONED_OUT = z.custom<Temporal.ZonedDateTime>(
  (v) => v instanceof Temporal.ZonedDateTime && v.calendarId === "iso8601",
  "time.expected_zoned",
);

const PLAIN_TIME_OUT = z.custom<Temporal.PlainTime>(
  (v) =>
    v instanceof Temporal.PlainTime && v.millisecond === 0 &&
    v.microsecond === 0 && v.nanosecond === 0,
  "time.expected_plain_time",
);

function succeeds(parse: () => unknown): boolean {
  try {
    parse();
    return true;
  } catch {
    return false;
  }
}

/** `2026-12-22T18:11:00.123Z`: UTC, exactly three fractional digits. */
export const zInstant = z.codec(
  z.iso.datetime({ offset: false, precision: 3 }).refine(
    (s) => succeeds(() => Temporal.Instant.from(s)),
    {
      message: "time.invalid_instant",
      params: { code: "time.invalid_instant" },
    },
  ),
  INSTANT_OUT,
  {
    decode: (s) => Temporal.Instant.from(s),
    encode: (i) => i.toString({ fractionalSecondDigits: 3 }),
  },
);

/** `PT5M`, `PT2H10M`, `PT0.5S`. Exact units only; encoded balanced to hours. */
export const zDuration = z.codec(
  z.iso.duration().refine(
    (s) =>
      succeeds(() => Temporal.Duration.from(s)) &&
      isExactDuration(Temporal.Duration.from(s)),
    {
      message: "time.duration_calendar_unit",
      params: { code: "time.duration_calendar_unit" },
    },
  ),
  DURATION_OUT,
  {
    decode: (s) => balance(Temporal.Duration.from(s)),
    encode: (d) => balance(d).toString(),
  },
);

/**
 * A signed exact duration for clock offsets. Canonical form is Temporal's
 * (`-PT0.84S`), not `PT-0.84S`.
 */
export const zSignedDuration = z.codec(
  z.string().regex(/^-?PT(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?$/, {
    error: "time.invalid_duration",
  }),
  z.custom<Temporal.Duration>(
    (v) => v instanceof Temporal.Duration && isExactDuration(v),
    "time.expected_exact_duration",
  ),
  {
    decode: (s) => balance(Temporal.Duration.from(s)),
    encode: (d) => balance(d).toString(),
  },
);

const ZONED_SHAPE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})\[[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*\]$/;

/** `2026-12-23T09:00:00+01:00[Europe/Zurich]` (RFC 9557). */
export const zZoned = z.codec(
  z.string().regex(ZONED_SHAPE, {
    error: "time.invalid_zoned",
  }).check((ctx) => {
    const s = ctx.value;
    if (succeeds(() => Temporal.ZonedDateTime.from(s, { offset: "reject" }))) {
      return;
    }
    const code = succeeds(() =>
        Temporal.ZonedDateTime.from(s, { offset: "ignore" })
      )
      ? "time.offset_mismatch"
      : "time.invalid_zoned";
    ctx.issues.push({
      code: "custom",
      message: code,
      input: s,
      params: { code },
    });
  }),
  ZONED_OUT,
  {
    decode: (s) => Temporal.ZonedDateTime.from(s, { offset: "reject" }),
    encode: (v) => v.toString({ calendarName: "never" }),
  },
);

/** `22:00` or `22:00:00`. Encoded without seconds when they are zero. */
export const zPlainTime = z.codec(
  z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/, {
    error: "time.invalid_plain_time",
  }),
  PLAIN_TIME_OUT,
  {
    decode: (s) => Temporal.PlainTime.from(s),
    encode: (t) =>
      t.toString({ smallestUnit: t.second === 0 ? "minute" : "second" }),
  },
);

const TIME_ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;

/** True for an IANA zone id the runtime knows. Offset zones (`+01:00`) are not ids. */
export function isTimeZoneId(s: string): s is TimeZoneId {
  return TIME_ZONE_SHAPE.test(s) &&
    succeeds(() => Temporal.ZonedDateTime.from(`1970-01-01T00:00[${s}]`));
}

/** An IANA zone id such as `Europe/Zurich`. */
export const zTimeZone = z.custom<TimeZoneId>(
  (v) => typeof v === "string" && isTimeZoneId(v),
  "time.invalid_time_zone",
);
