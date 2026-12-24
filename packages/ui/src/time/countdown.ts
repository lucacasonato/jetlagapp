// The state and the text of a deadline (04 §5.9.1). Pure functions: the
// components pass in server time, the deadline and what the rules say about
// pauses, and get back what to draw. Nothing here reads a clock or counts on
// its own. A paused timer is frozen from `remainingAtPause`, and a deadline
// that moved (an extension, outage grace) is simply a different `deadline`.

import { ZERO } from "@jetlag/time";
import type { IconName } from "@jetlag/tokens";

export const COUNTDOWN_KINDS = [
  "answer",
  "photoAnswer",
  "hidingPeriod",
  "move",
  "curse",
  "cooldown",
  "freeze",
  "gameDay",
  "sniper",
  "generic",
] as const;
export type CountdownKind = (typeof COUNTDOWN_KINDS)[number];

/** Which of 01's three clocks a deadline is measured on (01 §3.1). */
export const CLOCK_BASES = ["game", "wall", "hider"] as const;
export type ClockBasis = (typeof CLOCK_BASES)[number];

/** Why a timer is frozen (01 §3.2). */
export const PAUSE_REASONS = [
  "game",
  "rest",
  "move",
  "overdueQuestion",
] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

export const COUNTDOWN_STATES = [
  "scheduled",
  "normal",
  "attention",
  "urgent",
  "critical",
  "overdue",
  "paused",
  "done",
] as const;
export type CountdownState = (typeof COUNTDOWN_STATES)[number];

/** The remaining time at which each warning state starts. */
export interface Thresholds {
  readonly attention: Temporal.Duration;
  readonly urgent: Temporal.Duration;
  readonly critical: Temporal.Duration;
}

/** The clock a kind is measured on when the server does not say (04 §5.9.1). */
export const DEFAULT_BASIS: Readonly<Record<CountdownKind, ClockBasis>> = {
  answer: "game",
  photoAnswer: "game",
  hidingPeriod: "game",
  move: "game",
  curse: "game",
  cooldown: "game",
  freeze: "game",
  gameDay: "wall",
  sniper: "game",
  generic: "game",
};

const threshold = (
  attention: Temporal.DurationLike,
  urgent: Temporal.DurationLike,
  critical: Temporal.DurationLike,
): Thresholds => ({
  attention: Temporal.Duration.from(attention),
  urgent: Temporal.Duration.from(urgent),
  critical: Temporal.Duration.from(critical),
});

/** Default thresholds per kind: answer 5 min, photo 10/20 min, hiding period. */
export function defaultThresholds(kind: CountdownKind): Thresholds {
  switch (kind) {
    case "photoAnswer":
      return threshold({ minutes: 5 }, { minutes: 2 }, { seconds: 30 });
    case "hidingPeriod":
      return threshold({ minutes: 10 }, { minutes: 5 }, { minutes: 1 });
    case "gameDay":
      return threshold({ minutes: 30 }, { minutes: 10 }, { minutes: 1 });
    default:
      return threshold({ minutes: 2 }, { minutes: 1 }, { seconds: 15 });
  }
}

/** Kinds where a missed deadline is shown as time over, not a stop. */
export function countsUpByDefault(kind: CountdownKind): boolean {
  return kind === "answer" || kind === "photoAnswer";
}

export interface CountdownInput {
  /** Server time. */
  readonly now: Temporal.Instant;
  /** The server's deadline, already extended by the rules where they extend. */
  readonly deadline: Temporal.Instant;
  /** When the timer started: the ring's full circle. After `now`: scheduled. */
  readonly startedAt?: Temporal.Instant | undefined;
  /** The exact frozen value the server sends while the timer is paused. */
  readonly remainingAtPause?: Temporal.Duration | undefined;
  readonly pausedAt?: Temporal.Instant | undefined;
  /** When the response was accepted, for a timer that is finished early. */
  readonly doneAt?: Temporal.Instant | undefined;
  readonly thresholds: Thresholds;
  readonly overdueBehaviour: "countUp" | "stop";
}

export interface CountdownView {
  readonly state: CountdownState;
  /**
   * The number to show, never negative: time left, time over (`overdue`),
   * the frozen time (`paused`), the final time left (`done`) or the time until
   * the start (`scheduled`).
   */
  readonly shown: Temporal.Duration;
  /** Time left as a fraction of the whole, for the ring. */
  readonly progress: number | undefined;
}

const clamp = (d: Temporal.Duration): Temporal.Duration =>
  Temporal.Duration.compare(d, ZERO) < 0 ? ZERO : d;

const atMost = (a: Temporal.Duration, b: Temporal.Duration): boolean =>
  Temporal.Duration.compare(a, b) <= 0;

function fraction(
  left: Temporal.Duration,
  startedAt: Temporal.Instant | undefined,
  deadline: Temporal.Instant,
): number | undefined {
  if (startedAt === undefined) return undefined;
  const whole = deadline.since(startedAt).total({ unit: "milliseconds" });
  if (whole <= 0) return 0;
  const ratio = left.total({ unit: "milliseconds" }) / whole;
  return Math.min(1, Math.max(0, ratio));
}

/** What a deadline looks like at `now`. */
export function countdownView(input: CountdownInput): CountdownView {
  const { now, deadline, startedAt, thresholds } = input;
  if (input.doneAt !== undefined) {
    const left = clamp(deadline.since(input.doneAt));
    return {
      state: "done",
      shown: left,
      progress: fraction(left, startedAt, deadline),
    };
  }
  if (input.pausedAt !== undefined) {
    const frozen = clamp(
      input.remainingAtPause ?? deadline.since(input.pausedAt),
    );
    return {
      state: "paused",
      shown: frozen,
      progress: fraction(frozen, startedAt, deadline),
    };
  }
  if (startedAt !== undefined && Temporal.Instant.compare(now, startedAt) < 0) {
    return {
      state: "scheduled",
      shown: startedAt.since(now),
      progress: 1,
    };
  }
  if (Temporal.Instant.compare(now, deadline) >= 0) {
    const over = now.since(deadline);
    return {
      state: "overdue",
      shown: input.overdueBehaviour === "countUp" ? over : ZERO,
      progress: 0,
    };
  }
  const left = deadline.since(now);
  const state: CountdownState = atMost(left, thresholds.critical)
    ? "critical"
    : atMost(left, thresholds.urgent)
    ? "urgent"
    : atMost(left, thresholds.attention)
    ? "attention"
    : "normal";
  return { state, shown: left, progress: fraction(left, startedAt, deadline) };
}

/** The icon each state adds, so colour never carries the state alone. */
export function stateIcon(state: CountdownState): IconName {
  switch (state) {
    case "paused":
      return "time.pause";
    case "done":
      return "ui.check";
    case "overdue":
      return "ui.error";
    case "scheduled":
      return "time.hourglass";
    default:
      return "time.clock";
  }
}

/** The ordered thresholds that have been passed at a remaining time. */
export function passedThresholds(
  left: Temporal.Duration,
  marks: readonly Temporal.Duration[],
): Temporal.Duration[] {
  return marks.filter((mark) => atMost(left, mark));
}

/** Catalog keys of the words each state shows (04 §5.9.1). */
export const STATE_KEYS: Readonly<
  Record<Exclude<CountdownState, "normal">, string>
> = {
  scheduled: "game.countdown.state.scheduled",
  attention: "game.countdown.state.attention",
  urgent: "game.countdown.state.urgent",
  critical: "game.countdown.state.critical",
  overdue: "game.countdown.state.overdue",
  paused: "game.countdown.state.paused",
  done: "game.countdown.state.done",
};

export const PAUSE_REASON_KEYS: Readonly<Record<PauseReason, string>> = {
  game: "game.countdown.pauseReason.game",
  rest: "game.countdown.pauseReason.rest",
  move: "game.countdown.pauseReason.move",
  overdueQuestion: "game.countdown.pauseReason.overdueQuestion",
};

export const BASIS_KEYS: Readonly<Record<ClockBasis, string>> = {
  game: "game.countdown.basis.game",
  wall: "game.countdown.basis.wall",
  hider: "game.countdown.basis.hider",
};

/**
 * The digits of a countdown (04 §5.9.1): `m:ss` under an hour, `h:mm:ss` under
 * a day, `2d 03:05` beyond. It is a fixed timer display, so it is built from
 * the fields of the duration with the locale's digits and the colon of the
 * spec, not written as a sentence. Remaining time rounds up, time over down.
 */
export function formatCountdown(
  locale: string,
  shown: Temporal.Duration,
  rounding: "ceil" | "floor" = "ceil",
): string {
  const d = shown.round({
    largestUnit: "hour",
    smallestUnit: "second",
    roundingMode: rounding,
  });
  const plain = new Intl.NumberFormat(locale, { useGrouping: false });
  const two = new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumIntegerDigits: 2,
  });
  const days = Math.trunc(d.hours / 24);
  if (days >= 1) {
    const unit = new Intl.NumberFormat(locale, {
      style: "unit",
      unit: "day",
      unitDisplay: "narrow",
    });
    return `${unit.format(days)} ${two.format(d.hours - days * 24)}:${
      two.format(d.minutes)
    }`;
  }
  if (d.hours >= 1) {
    return `${plain.format(d.hours)}:${two.format(d.minutes)}:${
      two.format(d.seconds)
    }`;
  }
  return `${plain.format(d.minutes)}:${two.format(d.seconds)}`;
}
