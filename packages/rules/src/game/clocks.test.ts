// The matrix and the three clocks (01 §3.1, §3.2).
import { minutes } from "@jetlag/time";
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  type ClockCondition,
  elapsed,
  type Exclusions,
  hiderClock,
  isPausedAt,
  NO_EXCLUSIONS,
  pausedBy,
  projectedEndAt,
  remaining,
  type TimerKind,
  wallElapsed,
  WHAT_PAUSES_WHAT,
} from "./clocks.ts";

const T0 = Temporal.Instant.from("2026-12-23T09:00:00Z");
const t = (min: number) => T0.add(minutes(min));
const iv = (a: number, b: number | null) => ({
  start: t(a),
  end: b === null ? null : t(b),
});
const ex = (parts: Partial<Exclusions>): Exclusions => ({
  ...NO_EXCLUSIONS,
  ...parts,
});
const mins = (d: Temporal.Duration) => d.total({ unit: "minute" });

describe("what-pauses-what matrix (01 §3.2)", () => {
  // Conditions that pause each timer, from the table.
  const expected: Record<TimerKind, ClockCondition[]> = {
    hider_clock: [
      "game_pause",
      "rest_period",
      "move_window",
      "overdue_question",
    ],
    hiding_period: ["game_pause", "rest_period"],
    planning: ["game_pause", "rest_period"],
    question_deadline: ["game_pause", "rest_period", "move_window"],
    move_window: ["game_pause", "rest_period"],
    curse_duration: ["game_pause", "rest_period"],
    curse_cooldown: ["game_pause", "rest_period"],
    curse_cost: ["game_pause", "rest_period"],
    long_shot_window: ["game_pause", "rest_period"],
    seabird_auto_clear: ["game_pause", "rest_period"],
    reply_window: ["game_pause", "rest_period"],
    time_trap_growth: [
      "game_pause",
      "rest_period",
      "move_window",
      "overdue_question",
    ],
    claim_auto_confirm: ["game_pause", "rest_period"],
    hard_out: [],
  };

  test.each(Object.entries(expected))("%s", (kind, conditions) => {
    expect(pausedBy(kind as TimerKind)).toEqual(conditions);
  });

  test("end game keeps every timer running", () => {
    for (const row of Object.values(WHAT_PAUSES_WHAT)) {
      expect(["runs", "n/a"]).toContain(row.end_game);
    }
  });

  test("after found stops or ends what the matrix says", () => {
    expect(WHAT_PAUSES_WHAT.hider_clock.after_found).toBe("stopped");
    expect(WHAT_PAUSES_WHAT.time_trap_growth.after_found).toBe("stopped");
    expect(WHAT_PAUSES_WHAT.question_deadline.after_found).toBe("cancelled");
    expect(WHAT_PAUSES_WHAT.curse_duration.after_found).toBe("ended");
    expect(WHAT_PAUSES_WHAT.hard_out.after_found).toBe("runs");
  });

  test("each pausing condition freezes exactly the timers listed", () => {
    const conditions = [
      "game_pause",
      "rest_period",
      "move_window",
      "overdue_question",
    ] as const;
    for (const condition of conditions) {
      const e = ex({ [condition]: [iv(10, 20)] });
      for (const kind of Object.keys(expected) as TimerKind[]) {
        const frozen = expected[kind].includes(condition);
        expect(mins(elapsed(kind, t(0), t(30), e)), `${kind}/${condition}`)
          .toBe(frozen ? 20 : 30);
      }
    }
  });
});

describe("elapsed", () => {
  test("overlapping and open intervals count once", () => {
    const e = ex({
      game_pause: [iv(10, 20), iv(15, 25)],
      rest_period: [iv(40, null)],
    });
    expect(mins(elapsed("hiding_period", t(0), t(60), e))).toBe(
      60 - 15 - 20,
    );
  });

  test("intervals outside the window are ignored", () => {
    const e = ex({ game_pause: [iv(0, 5), iv(50, 60)] });
    expect(mins(elapsed("hiding_period", t(10), t(40), e))).toBe(30);
  });

  test("an empty or reversed window is zero", () => {
    expect(mins(elapsed("hard_out", t(10), t(10), NO_EXCLUSIONS))).toBe(0);
    expect(mins(elapsed("hard_out", t(10), t(5), NO_EXCLUSIONS))).toBe(0);
  });

  test("property: running time plus merged pause time is the whole window", () => {
    const interval = fc.tuple(
      fc.integer({ min: 0, max: 100 }),
      fc.integer({ min: 0, max: 100 }),
    ).map(([a, b]) => iv(Math.min(a, b), Math.max(a, b)));
    fc.assert(fc.property(
      fc.array(interval, { maxLength: 6 }),
      fc.array(interval, { maxLength: 6 }),
      (pauses, rests) => {
        const e = ex({ game_pause: pauses, rest_period: rests });
        const run = mins(elapsed("hiding_period", t(0), t(100), e));
        // Count paused minutes one by one.
        let paused = 0;
        for (let m = 0; m < 100; m++) {
          if (isPausedAt("hiding_period", t(m), e)) paused++;
        }
        expect(run + paused).toBe(100);
        // Never exceeds the wall clock.
        expect(run).toBeLessThanOrEqual(mins(wallElapsed(t(0), t(100))));
      },
    ));
  });
});

describe("timers", () => {
  test("remaining freezes across a pause and a rest", () => {
    // Hiding period of 30 min, started at t0, paused 10..20, rest 25..40.
    const timer = { startedAt: t(0), duration: minutes(30) };
    const e = ex({ game_pause: [iv(10, 20)], rest_period: [iv(25, 40)] });
    expect(mins(remaining("hiding_period", timer, t(5), e))).toBe(25);
    expect(mins(remaining("hiding_period", timer, t(15), e))).toBe(20);
    expect(mins(remaining("hiding_period", timer, t(24), e))).toBe(16);
    expect(mins(remaining("hiding_period", timer, t(30), e))).toBe(15);
    expect(mins(remaining("hiding_period", timer, t(45), e))).toBe(10);
    expect(mins(remaining("hiding_period", timer, t(55), e))).toBe(0);
    expect(projectedEndAt("hiding_period", timer, t(24), e)).toEqual(t(40));
  });

  test("projected end is null while paused or resting", () => {
    const timer = { startedAt: t(0), duration: minutes(30) };
    const e = ex({ game_pause: [iv(10, null)] });
    expect(projectedEndAt("hiding_period", timer, t(12), e)).toBeNull();
    const r = ex({ rest_period: [iv(10, null)] });
    expect(projectedEndAt("question_deadline", timer, t(12), r)).toBeNull();
  });

  test("a Move window freezes a question deadline but not a curse", () => {
    const timer = { startedAt: t(0), duration: minutes(5) };
    const e = ex({ move_window: [iv(1, 21)] });
    expect(mins(remaining("question_deadline", timer, t(10), e))).toBe(4);
    expect(projectedEndAt("question_deadline", timer, t(10), e)).toBeNull();
    expect(mins(remaining("curse_duration", timer, t(10), e))).toBe(0);
    expect(projectedEndAt("curse_duration", timer, t(2), e)).toEqual(t(5));
  });

  test("hard-out is on the wall clock and ignores pauses and rests", () => {
    const e = ex({
      game_pause: [iv(0, null)],
      rest_period: [iv(0, null)],
    });
    const timer = { startedAt: t(0), duration: minutes(60) };
    expect(mins(remaining("hard_out", timer, t(45), e))).toBe(15);
    expect(projectedEndAt("hard_out", timer, t(45), e)).toEqual(t(60));
  });

  test("a pause that is a Move later: remaining only shrinks while running", () => {
    const timer = { startedAt: t(0), duration: minutes(20) };
    const e = ex({ game_pause: [iv(5, 8)], move_window: [iv(8, 14)] });
    // Moves do not stop a curse; the pause does.
    expect(mins(remaining("curse_duration", timer, t(16), e))).toBe(7);
    // The question deadline stops for both.
    expect(mins(remaining("question_deadline", timer, t(16), e))).toBe(
      20 - (16 - 3 - 6),
    );
  });
});

describe("hider clock (01 §3.1)", () => {
  const run = { seekingStartedAt: t(60), stoppedAt: null };

  test("reads zero until seeking starts (V2-3)", () => {
    expect(
      mins(
        hiderClock(
          { seekingStartedAt: null, stoppedAt: null },
          t(200),
          NO_EXCLUSIONS,
        ),
      ),
    ).toBe(0);
  });

  test("excludes game pause, rest, Move window and overdue question", () => {
    const e = ex({
      game_pause: [iv(70, 75)],
      rest_period: [iv(90, 100)],
      move_window: [iv(110, 120)],
      overdue_question: [iv(130, 133)],
    });
    expect(mins(hiderClock(run, t(150), e))).toBe(90 - 5 - 10 - 10 - 3);
  });

  test("a Move window that overlaps an overdue question counts once", () => {
    const e = ex({
      move_window: [iv(70, 80)],
      overdue_question: [iv(75, 85)],
    });
    expect(mins(hiderClock(run, t(100), e))).toBe(40 - 15);
  });

  test("stops at the found claim, even if now is later", () => {
    const stopped = { seekingStartedAt: t(60), stoppedAt: t(100) };
    expect(mins(hiderClock(stopped, t(500), NO_EXCLUSIONS))).toBe(40);
  });

  test("keeps running through the end game", () => {
    // No input marks the end game: it never excludes anything.
    expect(mins(hiderClock(run, t(180), NO_EXCLUSIONS))).toBe(120);
  });

  test("open pause counts up to now", () => {
    const e = ex({ game_pause: [iv(80, null)] });
    expect(mins(hiderClock(run, t(200), e))).toBe(20);
  });
});

describe("wall clock", () => {
  test("always runs", () => {
    expect(mins(wallElapsed(t(0), t(95)))).toBe(95);
  });
});
