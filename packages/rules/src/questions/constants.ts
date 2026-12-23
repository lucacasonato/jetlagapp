// Question engine constants (01 §3.4, §4.7, PLAN R11). Durations are built at
// import time, so Temporal must exist first (see `loadTemporal` in
// @jetlag/time).
import { minutes, seconds } from "@jetlag/time";

/** A location fix is usable for a computed answer when at most this old (R11). */
export const FIX_MAX_AGE = seconds(60);

/** ... and accurate to within this many metres (R11). */
export const FIX_MAX_ACCURACY_METERS = 50;

/**
 * Reminders before the deadline, as a distance from it, in order (§3.4). The
 * T+0 reminder goes out with `QuestionDeadlinePassed`.
 */
export const REMINDERS_BEFORE_DEADLINE: readonly Temporal.Duration[] = [
  minutes(2),
  seconds(30),
];

/** While a question is overdue, the hider team is reminded this often (§3.4). */
export const OVERDUE_REMINDER_INTERVAL = minutes(2);

/** The server recomputes a pending answer at most this often (§4.7). */
export const RECOMPUTE_MIN_INTERVAL = seconds(10);

/** After an asserted answer, the next fresh anchor fix checks it within this (§4.7). */
export const ASSERTED_CHECK_WINDOW = minutes(10);
