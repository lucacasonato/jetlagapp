import { FakeClock } from "@jetlag/time";
import { expect, test } from "vitest";
import { formatDay } from "../format/formatters.ts";
import { dayLabel, dayOf, feedDays } from "./days.ts";
import type { FeedItem } from "./feed.ts";

const ZURICH = "Europe/Zurich";
const TOKYO = "Asia/Tokyo";
const LA = "America/Los_Angeles";

const instant = (iso: string) => Temporal.Instant.from(iso);
const date = (iso: string) => Temporal.PlainDate.from(iso);

function system(id: string, at: string): FeedItem {
  return { type: "system", id, at: instant(at), event: "runStarted" };
}

const unread = (id: string): FeedItem => ({ type: "unread", id, count: 2 });

test("an instant falls on the day of the viewer's wall clock", () => {
  // 23:30 UTC is already the next day in Zurich and Tokyo, not in LA.
  const at = instant("2026-12-27T23:30:00Z");
  expect(dayOf(at, "UTC").toString()).toBe("2026-12-27");
  expect(dayOf(at, ZURICH).toString()).toBe("2026-12-28");
  expect(dayOf(at, TOKYO).toString()).toBe("2026-12-28");
  expect(dayOf(at, LA).toString()).toBe("2026-12-27");
});

test("midnight belongs to the day it starts, a nanosecond before to the one before", () => {
  const midnight = instant("2026-12-27T23:00:00Z"); // 00:00 in Zurich
  expect(dayOf(midnight, ZURICH).toString()).toBe("2026-12-28");
  expect(dayOf(midnight.subtract({ nanoseconds: 1 }), ZURICH).toString())
    .toBe("2026-12-27");
});

test("a pill goes on the first item and on each change of day", () => {
  const items = [
    system("a", "2026-12-26T10:00:00Z"),
    system("b", "2026-12-26T22:59:59Z"), // 23:59:59 in Zurich
    system("c", "2026-12-26T23:00:00Z"), // 00:00 on the 27th
    system("d", "2026-12-27T12:00:00Z"),
  ];
  const days = feedDays(items, ZURICH);
  expect([...days.startsDay]).toEqual([
    ["a", "2026-12-26"],
    ["c", "2026-12-27"],
  ]);
  expect(days.dayOf.get("b")).toBe("2026-12-26");
  expect(days.dayOf.get("d")).toBe("2026-12-27");
});

test("the same items split differently in another zone", () => {
  const items = [
    system("a", "2026-12-26T10:00:00Z"),
    system("b", "2026-12-26T23:30:00Z"),
  ];
  expect([...feedDays(items, ZURICH).startsDay.keys()]).toEqual(["a", "b"]);
  expect([...feedDays(items, "UTC").startsDay.keys()]).toEqual(["a"]);
  // In Tokyo 10:00 UTC is already 19:00, 23:30 UTC the next morning.
  expect([...feedDays(items, TOKYO).startsDay.keys()]).toEqual(["a", "b"]);
  expect(feedDays(items, TOKYO).dayOf.get("b")).toBe("2026-12-27");
});

test("the pill goes above the new messages line when both fall on one spot", () => {
  const items = [
    system("a", "2026-12-26T20:00:00Z"),
    unread("u"),
    system("catchUp", "2026-12-27T08:00:00Z"),
    system("b", "2026-12-27T08:01:00Z"),
  ];
  const days = feedDays(items, ZURICH);
  expect([...days.startsDay]).toEqual([
    ["a", "2026-12-26"],
    ["u", "2026-12-27"],
  ]);
  expect(days.dayOf.get("u")).toBe("2026-12-27");
  expect(days.startsDay.has("catchUp")).toBe(false);
});

test("a new messages line inside a day changes nothing, and one at the end keeps its day", () => {
  const items = [
    system("a", "2026-12-27T08:00:00Z"),
    unread("u"),
    system("b", "2026-12-27T09:00:00Z"),
    unread("end"),
  ];
  const days = feedDays(items, ZURICH);
  expect([...days.startsDay.keys()]).toEqual(["a"]);
  expect(days.dayOf.get("u")).toBe("2026-12-27");
  expect(days.dayOf.get("end")).toBe("2026-12-27");
});

test("a list that opens on the new messages line has the pill on it", () => {
  const days = feedDays(
    [unread("u"), system("a", "2026-12-27T08:00:00Z")],
    ZURICH,
  );
  expect([...days.startsDay]).toEqual([["u", "2026-12-27"]]);
});

test("today and yesterday follow the fake clock across midnight", () => {
  const clock = new FakeClock(instant("2026-12-28T22:59:59Z")); // 23:59:59 in Zurich
  const day = dayOf(instant("2026-12-28T08:00:00Z"), ZURICH);
  const today = () => dayOf(clock.now(), ZURICH);
  expect(dayLabel(day, today())).toEqual({ kind: "today" });
  clock.advance(Temporal.Duration.from({ seconds: 1 }));
  expect(today().toString()).toBe("2026-12-29");
  expect(dayLabel(day, today())).toEqual({ kind: "yesterday" });
  clock.advance(Temporal.Duration.from({ hours: 24 }));
  expect(dayLabel(day, today())).toEqual({ kind: "date", withYear: false });
});

test("the year shows only when it is not the current year", () => {
  const today = date("2027-01-01");
  expect(dayLabel(date("2026-12-31"), today)).toEqual({ kind: "yesterday" });
  expect(dayLabel(date("2026-12-30"), today))
    .toEqual({ kind: "date", withYear: true });
  expect(dayLabel(date("2027-01-01"), today)).toEqual({ kind: "today" });
  expect(dayLabel(date("2026-06-01"), date("2026-12-28")))
    .toEqual({ kind: "date", withYear: false });
});

test("the date is written by Intl for the locale", () => {
  const day = date("2026-12-27");
  // The punctuation is the locale data's, so only the parts are checked.
  expect(formatDay({ locale: "en-GB" }, day)).toMatch(/^Sun,? 27 Dec$/);
  expect(formatDay({ locale: "en-GB" }, day, { year: true }))
    .toMatch(/^Sun,? 27 Dec,? 2026$/);
  expect(formatDay({ locale: "en" }, day)).toMatch(/^Sun,? Dec 27$/);
  expect(formatDay({ locale: "de" }, day)).toMatch(/^So\.?,? 27\. Dez\.?$/);
});
