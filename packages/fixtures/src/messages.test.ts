import { expect, test } from "vitest";
import catalog from "../messages/en/fixture.json" with { type: "json" };
import {
  deadlineAnnouncement,
  digitalTime,
  distanceAway,
  fixtureMessages,
  type FixtureRef,
  pendingQuestions,
  radarWithin,
  startsAt,
  station,
  timeLeft,
  value,
  waiting,
} from "./messages.ts";

function allRefs(): FixtureRef[] {
  const plain = Object.values(fixtureMessages).flatMap((group) =>
    Object.values(group)
  );
  const minute = Temporal.Duration.from("PT1M");
  return [
    ...plain,
    station("Zürich"),
    waiting(2),
    value("12"),
    timeLeft(minute),
    digitalTime(minute),
    startsAt(Temporal.Instant.from("2026-06-13T07:00:00Z")),
    distanceAway(3200),
    radarWithin({
      imperial: { unit: "mi", value: 0.25 },
      metric: { unit: "m", value: 500 },
    }),
    deadlineAnnouncement(minute),
    pendingQuestions(1),
  ];
}

test("every reference names a message in the fixture catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of allRefs()) expect(keys.has(ref.key)).toBe(true);
});

test("every message in the fixture catalog has a reference", () => {
  const used = new Set(allRefs().map((ref) => ref.key));
  expect([...Object.keys(catalog)].filter((key) => !used.has(key))).toEqual([]);
});
