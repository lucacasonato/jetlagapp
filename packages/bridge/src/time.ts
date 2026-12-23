// Time values cross the bridge as strings (05 §2.6, V2-4).
// TODO(RULES-01): replace these with the codecs from @jetlag/api/time and
// the helpers in @jetlag/time once they exist.
import { z } from "zod";

export const InstantString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .meta({
    description: "UTC instant, always exactly 3 fractional digits (05 §2.6.2).",
  })
  .brand<"InstantString">();
export type InstantString = z.infer<typeof InstantString>;

export const DurationString = z
  .string()
  .regex(/^PT(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?$/)
  .meta({
    description:
      "ISO 8601 duration with exact units only (hours, minutes, seconds).",
  })
  .brand<"DurationString">();
export type DurationString = z.infer<typeof DurationString>;

export const ZonedDateTimeString = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?[+-]\d{2}:\d{2}\[[^\]]+\]$/,
  )
  .meta({
    description: "RFC 9557 date-time with offset and bracketed IANA zone.",
  })
  .brand<"ZonedDateTimeString">();
export type ZonedDateTimeString = z.infer<typeof ZonedDateTimeString>;

export const TimeZoneId = z
  .string()
  .min(1)
  .meta({ description: "IANA time zone id, e.g. Europe/Zurich." })
  .brand<"TimeZoneId">();
export type TimeZoneId = z.infer<typeof TimeZoneId>;

const pad = (n: number, width: number) => String(n).padStart(width, "0");

/**
 * Converts an epoch millisecond count from a browser API (the only place
 * the bridge sees one) into the canonical Instant string. Pure integer
 * arithmetic, so it needs neither `Date` nor a Temporal global.
 */
export function epochMsToInstant(epochMs: number): InstantString {
  const ms = Math.round(epochMs);
  const days = Math.floor(ms / 86_400_000);
  const msOfDay = ms - days * 86_400_000;
  // Civil-from-days (H. Hinnant).
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) -
      Math.floor(doe / 146_096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  const hour = Math.floor(msOfDay / 3_600_000);
  const minute = Math.floor((msOfDay % 3_600_000) / 60_000);
  const second = Math.floor((msOfDay % 60_000) / 1000);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(hour, 2)}:${
    pad(minute, 2)
  }:${pad(second, 2)}.${pad(msOfDay % 1000, 3)}Z` as InstantString;
}

/** Balanced to hours, like the wire format. TODO(RULES-01): use @jetlag/time. */
export function msToDuration(epochMs: number): DurationString {
  const ms = Math.max(0, Math.round(epochMs));
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  const millis = ms % 60_000;
  let out = "PT";
  if (hours > 0) out += `${hours}H`;
  if (minutes > 0) out += `${minutes}M`;
  if (millis > 0 || out === "PT") out += `${millis / 1000}S`;
  return out as DurationString;
}

/**
 * Timer delay for a duration string. Mirrors `toTimerDelay` from
 * @jetlag/time, which is the only place a Duration should become a number.
 * TODO(RULES-01): import that instead.
 */
export function durationToTimerDelay(duration: DurationString): number {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(duration);
  if (!m) throw new RangeError(`invalid duration: ${duration}`);
  return Math.round(
    Number(m[1] ?? 0) * 3_600_000 + Number(m[2] ?? 0) * 60_000 +
      Number(m[3] ?? 0) * 1000,
  );
}
