import { expect, test } from "vitest";
import {
  type HapticPattern,
  type Haptics,
  playPattern,
} from "../context/haptics.ts";
import { VOICE_HAPTICS } from "./voice-haptics.ts";

/** A haptics service that writes what it plays, and a clock run by hand. */
function rig() {
  const log: string[] = [];
  const haptics: Haptics = {
    impact: (style, intensity) =>
      log.push(
        intensity === undefined
          ? `impact:${style}`
          : `impact:${style}@${intensity}`,
      ),
    notify: (kind) => log.push(`notify:${kind}`),
    selection: () => log.push("selection"),
  };
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  const schedule = (run: () => void, ms: number) => {
    const timer = { at: now + ms, run };
    timers.push(timer);
    return () => {
      timers = timers.filter((t) => t !== timer);
    };
  };
  const advance = (ms: number) => {
    now += ms;
    const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at);
    timers = timers.filter((t) => t.at > now);
    for (const t of due) t.run();
  };
  return { log, haptics, schedule, advance };
}

test("a pattern plays its first beat now and the rest on time", () => {
  const { log, haptics, schedule, advance } = rig();
  const pattern: HapticPattern = [
    { at: 0, impact: "light" },
    { at: 80, impact: "medium", intensity: 0.4 },
    { at: 200, notify: "success" },
    { at: 300, selection: true },
  ];
  playPattern(haptics, pattern, schedule);
  expect(log).toEqual(["impact:light"]);
  advance(79);
  expect(log).toEqual(["impact:light"]);
  advance(1);
  expect(log).toEqual(["impact:light", "impact:medium@0.4"]);
  advance(300);
  expect(log).toEqual([
    "impact:light",
    "impact:medium@0.4",
    "notify:success",
    "selection",
  ]);
});

test("stopping a pattern drops the beats not played yet", () => {
  const { log, haptics, schedule, advance } = rig();
  const stop = playPattern(haptics, VOICE_HAPTICS.start, schedule);
  stop();
  advance(1000);
  expect(log).toHaveLength(1);
});

test("every voice moment is a pattern of built-ins in time order", () => {
  for (const pattern of Object.values(VOICE_HAPTICS)) {
    expect(pattern.length).toBeGreaterThan(0);
    expect(pattern[0]!.at).toBe(0);
    const times = pattern.map((step) => step.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    for (const step of pattern) {
      if ("intensity" in step && step.intensity !== undefined) {
        expect(step.intensity).toBeGreaterThanOrEqual(0);
        expect(step.intensity).toBeLessThanOrEqual(1);
      }
    }
  }
});

test("the moments play what the table says", () => {
  const played = (pattern: HapticPattern) => {
    const { log, haptics, schedule, advance } = rig();
    playPattern(haptics, pattern, schedule);
    advance(10_000);
    return log;
  };
  expect(played(VOICE_HAPTICS.cancel)).toEqual(["notify:warning"]);
  expect(played(VOICE_HAPTICS.threshold)).toEqual(["selection"]);
  expect(played(VOICE_HAPTICS.lock)).toEqual(["impact:rigid"]);
  expect(played(VOICE_HAPTICS.start)).toHaveLength(VOICE_HAPTICS.start.length);
  expect(played(VOICE_HAPTICS.stop)).toHaveLength(VOICE_HAPTICS.stop.length);
});
