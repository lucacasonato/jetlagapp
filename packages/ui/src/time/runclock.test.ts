import { expect, test } from "vitest";
import {
  openPause,
  type RunBonuses,
  runClockTotal,
  visibleBonuses,
} from "./runclock.ts";

const T0 = Temporal.Instant.from("2026-06-13T07:00:00Z");
const elapsed = Temporal.Duration.from({ hours: 1, minutes: 12 });
const bonus: RunBonuses = { inHand: Temporal.Duration.from({ minutes: 18 }) };

test("a running clock adds the time since it started running", () => {
  const total = runClockTotal({
    state: "running",
    elapsed,
    runningSince: T0,
    now: T0.add({ minutes: 5, seconds: 30 }),
  });
  expect(total.total({ unit: "seconds" })).toBe(77 * 60 + 30);
});

test("paused and stopped clocks do not move", () => {
  for (const state of ["paused", "stopped"] as const) {
    const total = runClockTotal({
      state,
      elapsed,
      runningSince: T0,
      now: T0.add({ hours: 3 }),
    });
    expect(total.total({ unit: "minutes" })).toBe(72);
  }
});

test("before seeking starts the clock is zero", () => {
  const total = runClockTotal({
    state: "notStarted",
    elapsed,
    now: T0.add({ hours: 1 }),
  });
  expect(total.total({ unit: "seconds" })).toBe(0);
});

test("a clock never runs backwards when the server clock steps back", () => {
  const total = runClockTotal({
    state: "running",
    elapsed,
    runningSince: T0,
    now: T0.subtract({ seconds: 30 }),
  });
  expect(total.total({ unit: "minutes" })).toBe(72);
});

test("only the hider sees bonuses, and not in the seeker view", () => {
  expect(visibleBonuses("hider", "hero", bonus)).toBe(bonus);
  expect(visibleBonuses("hider", "compact", bonus)).toBe(bonus);
  expect(visibleBonuses("hider", "seekerView", bonus)).toBeUndefined();
  expect(visibleBonuses("seeker", "hero", bonus)).toBeUndefined();
  expect(visibleBonuses("spectator", "compact", bonus)).toBeUndefined();
});

test("no bonuses in hand shows nothing", () => {
  const none: RunBonuses = { inHand: Temporal.Duration.from({ seconds: 0 }) };
  expect(visibleBonuses("hider", "hero", none)).toBeUndefined();
  expect(visibleBonuses("hider", "hero", undefined)).toBeUndefined();
});

test("the open pause is the last interval without an end", () => {
  const closed = {
    start: T0,
    end: T0.add({ minutes: 1 }),
    reason: "move",
  } as const;
  const open = { start: T0.add({ minutes: 5 }), reason: "game" } as const;
  expect(openPause([closed])).toBeUndefined();
  expect(openPause([closed, open])).toBe(open);
});
