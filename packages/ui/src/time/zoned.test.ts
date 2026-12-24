import { expect, test } from "vitest";
import { dstNote, sameWallClock, zoneCity, zonedParts } from "./zoned.ts";

const zurich = (iso: string) =>
  Temporal.ZonedDateTime.from(`${iso}[Europe/Zurich]`);

test("the offset comes from the value, so summer and winter differ", () => {
  const summer = zurich("2026-06-13T09:00:00");
  const winter = zurich("2026-12-13T09:00:00");
  expect(summer.offsetNanoseconds).not.toBe(winter.offsetNanoseconds);
  // Tokyo has no daylight saving: the gap to Zurich changes with the season.
  const gap = (v: Temporal.ZonedDateTime) =>
    v.withTimeZone("Asia/Tokyo").hour - v.hour;
  expect(gap(summer)).toBe(7);
  expect(gap(winter)).toBe(8);
});

test("zones with the same wall clock at that instant show one line", () => {
  const value = zurich("2026-06-13T09:00:00");
  expect(sameWallClock(value, "Europe/Berlin")).toBe(true);
  expect(sameWallClock(value, "Asia/Tokyo")).toBe(false);
  expect(zonedParts("en", value, "Europe/Berlin", "time", "auto").viewerWhen)
    .toBeUndefined();
  expect(zonedParts("en", value, "Asia/Tokyo", "time", "auto").viewerWhen)
    .toBeTypeOf("string");
});

test("secondary line can be forced or switched off", () => {
  const value = zurich("2026-06-13T09:00:00");
  expect(zonedParts("en", value, "Europe/Zurich", "time", "always").viewerWhen)
    .toBeTypeOf("string");
  expect(zonedParts("en", value, "Asia/Tokyo", "time", "never").viewerWhen)
    .toBeUndefined();
});

test("days with a clock change carry a note", () => {
  expect(dstNote(zurich("2026-03-29T12:00:00"))).toBe("forward");
  expect(dstNote(zurich("2026-10-25T12:00:00"))).toBe("back");
  expect(dstNote(zurich("2026-06-13T12:00:00"))).toBeUndefined();
});

test("a wall time that happens twice is flagged", () => {
  expect(dstNote(zurich("2026-10-25T02:30:00+02:00"))).toBe("ambiguous");
  expect(dstNote(zurich("2026-10-25T02:30:00+01:00"))).toBe("ambiguous");
});

test("the zone is named by its city", () => {
  expect(zoneCity("America/Los_Angeles")).toBe("Los Angeles");
});
