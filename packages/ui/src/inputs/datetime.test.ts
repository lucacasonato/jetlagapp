import { expect, test } from "vitest";
import { fromInputValue, inputType, toInputValue } from "./datetime.ts";

test("each mode has its input type", () => {
  expect(inputType("date")).toBe("date");
  expect(inputType("time")).toBe("time");
  expect(inputType("datetime")).toBe("datetime-local");
});

test("a date and a time are written to the minute", () => {
  expect(toInputValue("date", Temporal.PlainDate.from("2026-12-23"), "UTC"))
    .toBe("2026-12-23");
  expect(toInputValue("time", Temporal.PlainTime.from("09:30:15"), "UTC"))
    .toBe("09:30");
  expect(toInputValue("date", undefined, "UTC")).toBe("");
});

test("a zoned value is shown as the wall time of the chosen zone", () => {
  const value = Temporal.ZonedDateTime.from("2026-06-13T07:00:00+00:00[UTC]");
  expect(toInputValue("datetime", value, "Europe/Zurich")).toBe(
    "2026-06-13T09:00",
  );
  expect(toInputValue("datetime", value, "Asia/Tokyo")).toBe(
    "2026-06-13T16:00",
  );
});

test("a value of the wrong kind is empty", () => {
  expect(toInputValue("time", Temporal.PlainDate.from("2026-12-23"), "UTC"))
    .toBe("");
});

test("parsing reads each mode and ignores empty and invalid text", () => {
  expect(fromInputValue("date", "2026-12-23", "UTC")?.toString()).toBe(
    "2026-12-23",
  );
  expect(fromInputValue("time", "09:30", "UTC")?.toString()).toBe("09:30:00");
  expect(fromInputValue("date", "", "UTC")).toBeUndefined();
  expect(fromInputValue("date", "not a date", "UTC")).toBeUndefined();
});

test("a wall time is turned into an instant in the room's zone", () => {
  const value = fromInputValue(
    "datetime",
    "2026-06-13T09:00",
    "Europe/Zurich",
  )!;
  expect(value.toInstant().toString()).toBe("2026-06-13T07:00:00Z");
  expect(value.timeZoneId).toBe("Europe/Zurich");
});

test("a time skipped by a clock change moves later", () => {
  // Zurich skips 02:00 to 03:00 on 2026-03-29.
  const value = fromInputValue(
    "datetime",
    "2026-03-29T02:30",
    "Europe/Zurich",
  )!;
  expect(value.toPlainDateTime().toString()).toBe("2026-03-29T03:30:00");
});
