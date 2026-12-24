import { expect, test } from "vitest";
import { FakeClock } from "@jetlag/time";
import {
  countdownView,
  defaultThresholds,
  formatCountdown,
  passedThresholds,
} from "./countdown.ts";
import { untilNextSecond } from "../context/clock.ts";

const T0 = Temporal.Instant.from("2026-06-13T07:00:00Z");
const at = (seconds: number) => T0.add({ seconds });

const base = {
  deadline: at(300),
  startedAt: T0,
  thresholds: defaultThresholds("answer"),
  overdueBehaviour: "countUp" as const,
};

test("the state follows the remaining time", () => {
  const clock = new FakeClock(T0);
  const states: string[] = [];
  for (const seconds of [0, 170, 190, 250, 290]) {
    clock.set(at(seconds));
    states.push(countdownView({ ...base, now: clock.now() }).state);
  }
  expect(states).toEqual([
    "normal",
    "normal",
    "attention",
    "urgent",
    "critical",
  ]);
});

test("past the deadline it counts up, or stops at zero", () => {
  const over = countdownView({ ...base, now: at(372) });
  expect(over.state).toBe("overdue");
  expect(over.shown.total({ unit: "seconds" })).toBe(72);
  const stopped = countdownView({
    ...base,
    overdueBehaviour: "stop",
    now: at(372),
  });
  expect(stopped.shown.total({ unit: "seconds" })).toBe(0);
});

test("a paused timer shows the server's frozen value, whatever the time", () => {
  const frozen = Temporal.Duration.from({ seconds: 95 });
  const input = {
    ...base,
    pausedAt: at(205),
    remainingAtPause: frozen,
  };
  for (const seconds of [210, 400, 900]) {
    const view = countdownView({ ...input, now: at(seconds) });
    expect(view.state).toBe("paused");
    expect(view.shown.total({ unit: "seconds" })).toBe(95);
  }
});

test("an extended deadline is a different deadline, nothing is added locally", () => {
  const before = countdownView({ ...base, now: at(290) });
  const after = countdownView({ ...base, deadline: at(490), now: at(290) });
  expect(before.state).toBe("critical");
  expect(after.state).toBe("normal");
  expect(after.shown.total({ unit: "seconds" })).toBe(200);
});

test("before the start it is scheduled and shows the time until the start", () => {
  const view = countdownView({
    ...base,
    startedAt: at(60),
    deadline: at(660),
    now: at(10),
  });
  expect(view.state).toBe("scheduled");
  expect(view.shown.total({ unit: "seconds" })).toBe(50);
});

test("a timer finished early is done and keeps its final time", () => {
  const view = countdownView({ ...base, doneAt: at(120), now: at(500) });
  expect(view.state).toBe("done");
  expect(view.shown.total({ unit: "seconds" })).toBe(180);
});

test("the ring fraction is the time left over the whole", () => {
  expect(countdownView({ ...base, now: at(75) }).progress).toBe(0.75);
  expect(
    countdownView({ ...base, startedAt: undefined, now: at(75) }).progress,
  ).toBeUndefined();
});

test("thresholds passed are the marks at or above the remaining time", () => {
  const marks = [
    Temporal.Duration.from({ minutes: 2 }),
    Temporal.Duration.from({ minutes: 1 }),
    Temporal.Duration.from({ seconds: 15 }),
  ];
  expect(passedThresholds(Temporal.Duration.from({ seconds: 90 }), marks))
    .toHaveLength(1);
  expect(passedThresholds(Temporal.Duration.from({ seconds: 10 }), marks))
    .toHaveLength(3);
});

test("digits: mm:ss under an hour, h:mm:ss under a day, days beyond", () => {
  expect(formatCountdown("en", Temporal.Duration.from({ seconds: 272 })))
    .toBe("4:32");
  expect(
    formatCountdown("en", Temporal.Duration.from({ seconds: 3725 })),
  ).toBe("1:02:05");
  expect(
    formatCountdown("en", Temporal.Duration.from({ hours: 51, minutes: 5 })),
  ).toBe("2d 03:05");
});

test("digits follow the locale's numerals", () => {
  expect(formatCountdown("ar-EG", Temporal.Duration.from({ seconds: 272 })))
    .toBe("٤:٣٢");
});

test("remaining time rounds up, time over rounds down", () => {
  const part = Temporal.Duration.from({ milliseconds: 400 });
  expect(formatCountdown("en", part, "ceil")).toBe("0:01");
  expect(formatCountdown("en", part, "floor")).toBe("0:00");
});

test("ticks are aligned to the next whole second of server time", () => {
  const now = Temporal.Instant.from("2026-06-13T07:00:00.250Z");
  expect(untilNextSecond(now).total({ unit: "milliseconds" })).toBe(750);
  expect(untilNextSecond(T0).total({ unit: "milliseconds" })).toBe(1000);
});
