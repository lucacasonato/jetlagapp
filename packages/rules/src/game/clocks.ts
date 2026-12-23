// The three clocks and the what-pauses-what matrix (01 §3.1, §3.2).
//
// Everything here is a pure function of intervals. A game's pause and rest
// history comes from the game state (`exclusionsOf` in state.ts). The run
// supplies Move windows and overdue questions as typed inputs (RULES-05).
import { clampNonNegative, ZERO } from "@jetlag/time";

/** A span of time. `end: null` means it is still open. */
export interface Interval {
  start: Temporal.Instant;
  end: Temporal.Instant | null;
}

/** Why a timer may stop. The columns of the matrix. */
export type ClockCondition =
  | "game_pause"
  | "rest_period"
  | "move_window"
  | "overdue_question"
  | "end_game"
  | "after_found";

export type TimerKind =
  | "hider_clock"
  | "hiding_period"
  | "planning"
  | "question_deadline"
  | "move_window"
  | "curse_duration"
  | "curse_cooldown"
  | "curse_cost"
  | "long_shot_window"
  | "seabird_auto_clear"
  | "reply_window"
  | "time_trap_growth"
  | "claim_auto_confirm"
  | "hard_out";

/**
 * What a condition does to a timer: it pauses it, lets it run, or ends it
 * for good. `n/a` means the pair cannot happen.
 */
export type Effect =
  | "paused"
  | "runs"
  | "n/a"
  | "stopped"
  | "cancelled"
  | "ended";

const P = "paused" as const;
const R = "runs" as const;
const NA = "n/a" as const;

type Row = readonly [
  gamePause: Effect,
  rest: Effect,
  moveWindow: Effect,
  overdue: Effect,
  endGame: Effect,
  afterFound: Effect,
];

const COLUMNS: readonly ClockCondition[] = [
  "game_pause",
  "rest_period",
  "move_window",
  "overdue_question",
  "end_game",
  "after_found",
];

const ROWS: Readonly<Record<TimerKind, Row>> = {
  hider_clock: [P, P, P, P, R, "stopped"],
  hiding_period: [P, P, NA, NA, NA, NA],
  planning: [P, P, NA, NA, NA, NA],
  question_deadline: [P, P, P, NA, R, "cancelled"],
  move_window: [P, P, NA, NA, NA, NA],
  curse_duration: [P, P, R, R, R, "ended"],
  curse_cooldown: [P, P, R, R, R, "ended"],
  curse_cost: [P, P, R, R, R, NA],
  long_shot_window: [P, P, R, R, R, "ended"],
  seabird_auto_clear: [P, P, R, R, R, "ended"],
  reply_window: [P, P, R, R, R, "ended"],
  time_trap_growth: [P, P, P, P, R, "stopped"],
  claim_auto_confirm: [P, P, R, R, R, NA],
  hard_out: [R, R, R, R, R, R],
};

/** The authoritative matrix, row by row (01 §3.2). */
export const WHAT_PAUSES_WHAT: Readonly<
  Record<TimerKind, Readonly<Record<ClockCondition, Effect>>>
> = Object.fromEntries(
  Object.entries(ROWS).map(([kind, row]) => [
    kind,
    Object.fromEntries(COLUMNS.map((c, i) => [c, row[i]])),
  ]),
) as Record<TimerKind, Record<ClockCondition, Effect>>;

/** The conditions that pause `kind`. */
export function pausedBy(kind: TimerKind): readonly ClockCondition[] {
  return COLUMNS.filter((c) => WHAT_PAUSES_WHAT[kind][c] === "paused");
}

/** The conditions that are interval-based inputs. */
type ExclusionKey =
  | "game_pause"
  | "rest_period"
  | "move_window"
  | "overdue_question";

/**
 * Intervals of each pausing condition. Game pause and rest come from the game
 * state. Move windows and overdue questions come from the run (RULES-05).
 * Conditions the run does not use stay empty.
 */
export type Exclusions = Readonly<Record<ExclusionKey, readonly Interval[]>>;

export const NO_EXCLUSIONS: Exclusions = {
  game_pause: [],
  rest_period: [],
  move_window: [],
  overdue_question: [],
};

/** The run's part of the exclusions (typed hook for RULES-05). */
export interface RunExclusions {
  moveWindows: readonly Interval[];
  /** From the instant `remaining` hit zero to the answer's receipt. */
  overdueQuestions: readonly Interval[];
}

/** Merges the game's exclusions with a run's. */
export function withRun(game: Exclusions, run: RunExclusions): Exclusions {
  return {
    ...game,
    move_window: run.moveWindows,
    overdue_question: run.overdueQuestions,
  };
}

function span(a: Temporal.Instant, b: Temporal.Instant): Temporal.Duration {
  return a.until(b, { largestUnit: "hour" });
}

function earlier(a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(a, b) <= 0 ? a : b;
}

function later(a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(a, b) >= 0 ? a : b;
}

type Closed = { start: Temporal.Instant; end: Temporal.Instant };

/** The excluded intervals for `kind` inside `[from, to]`, sorted and merged. */
function mergedExcluded(
  kind: TimerKind,
  from: Temporal.Instant,
  to: Temporal.Instant,
  ex: Exclusions,
): Closed[] {
  const clipped: Closed[] = [];
  for (const condition of pausedBy(kind)) {
    for (const i of ex[condition as ExclusionKey]) {
      const start = later(i.start, from);
      const end = earlier(i.end ?? to, to);
      if (Temporal.Instant.compare(start, end) < 0) {
        clipped.push({ start, end });
      }
    }
  }
  clipped.sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  const merged: Closed[] = [];
  for (const i of clipped) {
    const last = merged.at(-1);
    if (
      last !== undefined && Temporal.Instant.compare(i.start, last.end) <= 0
    ) {
      last.end = later(last.end, i.end);
    } else {
      merged.push({ ...i });
    }
  }
  return merged;
}

/** How long `kind` actually ran between `from` and `to`. */
export function elapsed(
  kind: TimerKind,
  from: Temporal.Instant,
  to: Temporal.Instant,
  ex: Exclusions,
): Temporal.Duration {
  if (Temporal.Instant.compare(to, from) <= 0) return ZERO;
  let total = span(from, to);
  for (const i of mergedExcluded(kind, from, to, ex)) {
    total = total.subtract(span(i.start, i.end));
  }
  return clampNonNegative(total.round({ largestUnit: "hour" }));
}

/** True when a pausing condition of `kind` holds at `at`. */
export function isPausedAt(
  kind: TimerKind,
  at: Temporal.Instant,
  ex: Exclusions,
): boolean {
  for (const condition of pausedBy(kind)) {
    for (const i of ex[condition as ExclusionKey]) {
      if (
        Temporal.Instant.compare(i.start, at) <= 0 &&
        (i.end === null || Temporal.Instant.compare(at, i.end) < 0)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** A timer that counts `duration` of running time from `startedAt`. */
export interface ClockTimer {
  startedAt: Temporal.Instant;
  duration: Temporal.Duration;
}

/** `max(PT0S, duration - running time so far)` (01 §3.1). */
export function remaining(
  kind: TimerKind,
  timer: ClockTimer,
  now: Temporal.Instant,
  ex: Exclusions,
): Temporal.Duration {
  const left = timer.duration.subtract(
    elapsed(kind, timer.startedAt, now, ex),
  );
  return clampNonNegative(left.round({ largestUnit: "hour" }));
}

/**
 * When the timer ends if nothing changes. `null` while a pausing condition
 * holds. The scheduler recomputes it on every pause, resume, rest, Move and
 * overdue transition.
 */
export function projectedEndAt(
  kind: TimerKind,
  timer: ClockTimer,
  now: Temporal.Instant,
  ex: Exclusions,
): Temporal.Instant | null {
  if (isPausedAt(kind, now, ex)) return null;
  return now.add(remaining(kind, timer, now, ex));
}

/** Where a run's hider clock stands (the run supplies these). */
export interface HiderClockInput {
  /** `null` before seeking starts, so the clock reads `PT0S` (V2-3). */
  seekingStartedAt: Temporal.Instant | null;
  /** Found claim or hard-out. The clock stops there. */
  stoppedAt: Temporal.Instant | null;
}

export function hiderClock(
  run: HiderClockInput,
  now: Temporal.Instant,
  ex: Exclusions,
): Temporal.Duration {
  if (run.seekingStartedAt === null) return ZERO;
  const until = run.stoppedAt === null ? now : earlier(now, run.stoppedAt);
  return elapsed("hider_clock", run.seekingStartedAt, until, ex);
}

/** Wall clock: always runs. Used for the hard-out and schedule times. */
export function wallElapsed(
  from: Temporal.Instant,
  to: Temporal.Instant,
): Temporal.Duration {
  return span(from, to);
}
