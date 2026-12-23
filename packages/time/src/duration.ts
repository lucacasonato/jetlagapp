// Helpers for exact-time durations (01 §0.5, 05 §2.6.1).
// A duration here has hours, minutes, seconds and sub-seconds only.

/** Longest delay `toTimerDelay` returns. The scheduler re-arms after this. */
export const MAX_TIMER_DELAY: Temporal.Duration = Temporal.Duration.from({
  hours: 6,
});

/** True when the duration has no calendar component (no Y, M, W or D). */
export function isExactDuration(d: Temporal.Duration): boolean {
  return d.years === 0 && d.months === 0 && d.weeks === 0 && d.days === 0;
}

/** Hours-balanced form. Throws `RangeError` if `d` has a calendar component. */
export function balance(d: Temporal.Duration): Temporal.Duration {
  if (!isExactDuration(d)) {
    throw new RangeError("duration has a calendar component");
  }
  return d.round({ largestUnit: "hour" });
}

export function hours(n: number): Temporal.Duration {
  return balance(Temporal.Duration.from({ hours: n }));
}

export function minutes(n: number): Temporal.Duration {
  return balance(Temporal.Duration.from({ minutes: n }));
}

export function seconds(n: number): Temporal.Duration {
  return balance(Temporal.Duration.from({ seconds: n }));
}

export function milliseconds(n: number): Temporal.Duration {
  return balance(Temporal.Duration.from({ milliseconds: n }));
}

/** `PT0S`. */
export const ZERO: Temporal.Duration = Temporal.Duration.from({ seconds: 0 });

/** `d`, or zero if it is negative. */
export function clampNonNegative(d: Temporal.Duration): Temporal.Duration {
  return Temporal.Duration.compare(d, ZERO) < 0 ? ZERO : d;
}

/**
 * Multiplies a duration (percentage bonuses, Tiny Home x1.5, Seventh Seal x2).
 * The result is rounded half-up to whole seconds and balanced to hours.
 * Together with `toTimerDelay`, the only place a duration becomes a number.
 * The number never leaves this function.
 */
export function scale(d: Temporal.Duration, factor: number): Temporal.Duration {
  if (!Number.isFinite(factor)) throw new RangeError("factor must be finite");
  const scaledMs = balance(d).total({ unit: "millisecond" }) * factor;
  const wholeSeconds = Math.floor(scaledMs / 1000 + 0.5);
  return balance(Temporal.Duration.from({ seconds: wholeSeconds }));
}

/**
 * Milliseconds for `setTimeout`, clamped to `[0, MAX_TIMER_DELAY]` and rounded
 * up so a timer never fires early. The only other place a duration becomes a
 * number. It must go straight into a timer call.
 */
export function toTimerDelay(d: Temporal.Duration): number {
  if (Temporal.Duration.compare(d, ZERO) <= 0) return 0;
  const max = MAX_TIMER_DELAY.total({ unit: "millisecond" });
  const ms = Math.ceil(balance(d).total({ unit: "millisecond" }));
  return Math.min(ms, max);
}
