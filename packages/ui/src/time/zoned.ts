// What ZonedTime shows (04 §5.5): a zoned date-time in the room's zone, a
// second line in the viewer's zone when the two differ, and a note on days
// when the clocks change. The offset always comes from the zoned value, so
// daylight saving is never a fixed number. Pure functions.

export const ZONED_STYLES = ["time", "date", "datetime", "relative"] as const;
export type ZonedStyle = (typeof ZONED_STYLES)[number];

export type DstNote = "forward" | "back" | "ambiguous";

/** Whether two zones show the same wall clock at this instant. */
export function sameWallClock(
  value: Temporal.ZonedDateTime,
  viewerTimeZone: string,
): boolean {
  const there = value.withTimeZone(viewerTimeZone);
  return there.offsetNanoseconds === value.offsetNanoseconds;
}

/**
 * The note for a day on which the clocks change in the value's zone, or for a
 * wall time that happens twice. A wall time that is skipped cannot be a
 * `ZonedDateTime`: it was moved forward when it was made, and the day note
 * says so.
 */
export function dstNote(value: Temporal.ZonedDateTime): DstNote | undefined {
  const start = value.startOfDay();
  const next = start.add({ days: 1 }).startOfDay();
  const change = next.offsetNanoseconds - start.offsetNanoseconds;
  const plain = value.toPlainDateTime();
  const earlier = plain.toZonedDateTime(value.timeZoneId, {
    disambiguation: "earlier",
  });
  const later = plain.toZonedDateTime(value.timeZoneId, {
    disambiguation: "later",
  });
  if (!earlier.equals(later)) return "ambiguous";
  if (change > 0) return "forward";
  if (change < 0) return "back";
  return undefined;
}

/** "Zurich" for `Europe/Zurich`. */
export function zoneCity(timeZoneId: string): string {
  return (timeZoneId.split("/").at(-1) ?? timeZoneId).replaceAll("_", " ");
}

export interface ZonedParts {
  readonly when: string;
  readonly zone: string;
  /** Present when the viewer's wall clock differs. */
  readonly viewerWhen: string | undefined;
  readonly note: DstNote | undefined;
}

function pattern(
  style: Exclude<ZonedStyle, "relative">,
): Intl.DateTimeFormatOptions {
  switch (style) {
    case "time":
      return { timeStyle: "short" };
    case "date":
      return { weekday: "short", day: "numeric", month: "short" };
    case "datetime":
      return {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
      };
  }
}

/** The texts of a ZonedTime. `relative` is written by the caller. */
export function zonedParts(
  locale: string,
  value: Temporal.ZonedDateTime,
  viewerTimeZone: string,
  style: Exclude<ZonedStyle, "relative">,
  showSecondary: "auto" | "always" | "never",
): ZonedParts {
  const differs = !sameWallClock(value, viewerTimeZone);
  const secondary = showSecondary === "always" ||
    (showSecondary === "auto" && differs);
  const options = pattern(style);
  return {
    when: value.toLocaleString(locale, options),
    zone: zoneCity(value.timeZoneId),
    viewerWhen: secondary
      ? value.withTimeZone(viewerTimeZone).toLocaleString(locale, options)
      : undefined,
    note: dstNote(value),
  };
}
