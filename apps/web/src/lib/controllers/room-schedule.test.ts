import { expect, test } from "vitest";
import {
  evaluateHardOut,
  evaluateSchedule,
  nextDay,
  resolveWall,
  zoneOptions,
} from "./room-schedule.ts";

const date = (text: string) => Temporal.PlainDate.from(text);
const time = (text: string) => Temporal.PlainTime.from(text);
const ZURICH = "Europe/Zurich";

test("an ordinary wall time resolves to one zoned time", () => {
  const wall = resolveWall(date("2026-06-14"), time("09:00"), ZURICH);
  expect(wall.kind).toBe("ok");
  if (wall.kind === "ok") {
    expect(wall.value.toString()).toBe(
      "2026-06-14T09:00:00+02:00[Europe/Zurich]",
    );
  }
});

test("a time skipped by the spring clock change is a gap, not a shift", () => {
  expect(resolveWall(date("2026-03-29"), time("02:30"), ZURICH).kind).toBe(
    "gap",
  );
});

test("a time that happens twice asks which one, and keeps the answer", () => {
  const open = resolveWall(date("2026-10-25"), time("02:30"), ZURICH);
  expect(open.kind).toBe("ambiguous");
  const first = resolveWall(
    date("2026-10-25"),
    time("02:30"),
    ZURICH,
    "earlier",
  );
  const second = resolveWall(
    date("2026-10-25"),
    time("02:30"),
    ZURICH,
    "later",
  );
  if (first.kind !== "ambiguous" || second.kind !== "ambiguous") {
    throw new Error("expected ambiguous");
  }
  expect(first.chosen?.offset).toBe("+02:00");
  expect(second.chosen?.offset).toBe("+01:00");
});

test("an incomplete day has required problems and no times", () => {
  const result = evaluateSchedule(
    [{ id: "a", date: date("2026-06-14") }],
    ZURICH,
  );
  expect(result.valid).toBe(false);
  expect(result.days[0]?.problems.map((p) => `${p.field}:${p.code}`)).toEqual([
    "start:required",
    "end:required",
  ]);
});

test("a day must end after it starts and not overlap the one before", () => {
  const result = evaluateSchedule(
    [
      {
        id: "a",
        date: date("2026-06-14"),
        start: time("09:00"),
        end: time("21:00"),
      },
      {
        id: "b",
        date: date("2026-06-14"),
        start: time("20:00"),
        end: time("19:00"),
      },
    ],
    ZURICH,
  );
  expect(result.days[1]?.problems.map((p) => p.code)).toEqual([
    "end_not_after_start",
    "overlaps_previous",
  ]);
  expect(result.valid).toBe(false);
});

test("a rest is the exact time between the zoned times and warns when short", () => {
  const result = evaluateSchedule(
    [
      {
        id: "a",
        date: date("2026-06-13"),
        start: time("09:00"),
        end: time("21:00"),
      },
      {
        id: "b",
        date: date("2026-06-14"),
        start: time("09:00"),
        end: time("18:00"),
      },
      {
        id: "c",
        date: date("2026-06-14"),
        start: time("23:00"),
        end: time("23:30"),
      },
    ],
    ZURICH,
  );
  expect(result.valid).toBe(true);
  expect(result.rests[0]?.duration.toString()).toBe("PT12H");
  expect(result.rests[0]?.short).toBe(false);
  expect(result.rests[1]?.duration.toString()).toBe("PT5H");
  expect(result.rests[1]?.short).toBe(true);
});

test("a rest across the autumn clock change is one hour longer and says so", () => {
  const result = evaluateSchedule(
    [
      {
        id: "a",
        date: date("2026-10-24"),
        start: time("09:00"),
        end: time("21:00"),
      },
      {
        id: "b",
        date: date("2026-10-25"),
        start: time("09:00"),
        end: time("18:00"),
      },
    ],
    ZURICH,
  );
  expect(result.rests[0]?.duration.toString()).toBe("PT13H");
  expect(result.rests[0]?.dst).toBe("back");
});

test("a rest across the spring clock change is one hour shorter", () => {
  const result = evaluateSchedule(
    [
      {
        id: "a",
        date: date("2026-03-28"),
        start: time("09:00"),
        end: time("21:00"),
      },
      {
        id: "b",
        date: date("2026-03-29"),
        start: time("09:00"),
        end: time("18:00"),
      },
    ],
    ZURICH,
  );
  expect(result.rests[0]?.duration.toString()).toBe("PT11H");
  expect(result.rests[0]?.dst).toBe("forward");
});

test("the same wall times in another zone give other instants", () => {
  const input = [
    {
      id: "a",
      date: date("2026-06-14"),
      start: time("09:00"),
      end: time("21:00"),
    },
  ];
  const zurich = evaluateSchedule(input, ZURICH).days[0]?.startsAt;
  const newYork = evaluateSchedule(input, "America/New_York").days[0]?.startsAt;
  expect(zurich?.toInstant().toString()).toBe("2026-06-14T07:00:00Z");
  expect(newYork?.toInstant().toString()).toBe("2026-06-14T13:00:00Z");
});

test("the next day keeps the times and moves the date", () => {
  const next = nextDay("b", {
    id: "a",
    date: date("2026-06-14"),
    start: time("09:00"),
    end: time("21:00"),
  });
  expect(next.date?.toString()).toBe("2026-06-15");
  expect(next.start?.toString()).toBe("09:00:00");
  expect(nextDay("a", undefined)).toEqual({ id: "a" });
});

test("the hard out must come after the first game day starts", () => {
  const first = evaluateSchedule(
    [{
      id: "a",
      date: date("2026-06-14"),
      start: time("09:00"),
      end: time("21:00"),
    }],
    ZURICH,
  ).days[0]?.startsAt;
  const early = evaluateHardOut(
    { enabled: true, date: date("2026-06-14"), time: time("08:00") },
    ZURICH,
    first,
  );
  expect(early.problem).toEqual({ field: "date", code: "before_first_day" });
  const fine = evaluateHardOut(
    { enabled: true, date: date("2026-06-15"), time: time("18:00") },
    ZURICH,
    first,
  );
  expect(fine.problem).toBeUndefined();
  expect(fine.at?.toString()).toBe("2026-06-15T18:00:00+02:00[Europe/Zurich]");
  expect(
    evaluateHardOut({ enabled: true }, ZURICH, first).problem?.code,
  ).toBe("required");
});

test("zone options always include the current zone", () => {
  expect(zoneOptions("Etc/Odd")).toContain("Etc/Odd");
  expect(zoneOptions(ZURICH)).toContain(ZURICH);
});
