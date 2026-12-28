import type { FeedItem } from "./feed.ts";

// Day separators for the feed list: where a calendar day starts, in the
// viewer's time zone, and what its pill says. Pure, so the day boundaries are
// tested without a page or a real clock.

/** The calendar day of an instant on the viewer's wall clock. */
export function dayOf(
  at: Temporal.Instant,
  timeZone: string,
): Temporal.PlainDate {
  return at.toZonedDateTimeISO(timeZone).toPlainDate();
}

/**
 * The day each item belongs to, and where a pill goes. A pill stands before
 * the first item of every day, the first item of the list included. The
 * "new messages" line has no time: it belongs to the item after it, so a pill
 * that falls on the same spot goes above the line. A line with nothing dated
 * after it belongs to the day before.
 */
export interface FeedDays {
  /** Item id to its day, as an ISO date (`2026-12-27`). */
  readonly dayOf: ReadonlyMap<string, string>;
  /** Item id to the day whose pill is drawn above it. */
  readonly startsDay: ReadonlyMap<string, string>;
}

export function feedDays(
  items: readonly FeedItem[],
  timeZone: string,
): FeedDays {
  const days = new Map<string, string>();
  const starts = new Map<string, string>();
  let last: string | undefined;
  // Undated items waiting for the next dated one.
  let pending: string[] = [];
  for (const item of items) {
    if (item.type === "unread") {
      pending.push(item.id);
      continue;
    }
    const day = dayOf(item.at, timeZone).toString();
    const first = pending[0] ?? item.id;
    for (const id of pending) days.set(id, day);
    pending = [];
    days.set(item.id, day);
    if (day !== last) starts.set(first, day);
    last = day;
  }
  if (pending.length > 0 && last !== undefined) {
    for (const id of pending) days.set(id, last);
  }
  return { dayOf: days, startsDay: starts };
}

export type DayLabel =
  | { readonly kind: "today" }
  | { readonly kind: "yesterday" }
  | { readonly kind: "date"; readonly withYear: boolean };

/**
 * What the pill says: "Today", "Yesterday", or the weekday and date, with
 * the year only when it is not this year. `today` is the viewer's day now.
 */
export function dayLabel(
  day: Temporal.PlainDate,
  today: Temporal.PlainDate,
): DayLabel {
  if (day.equals(today)) return { kind: "today" };
  if (day.equals(today.subtract({ days: 1 }))) return { kind: "yesterday" };
  return { kind: "date", withYear: day.year !== today.year };
}
