// Game-day schedule checks (01 §1.2 start preconditions, §3.8).
import { RECOMMENDED_REST_PERIOD } from "../constants.ts";
import type { ScheduledGameDay } from "./state.ts";

const cmp = Temporal.Instant.compare;

/**
 * Why a schedule is unusable, or `null`. Days are numbered from 1 in order,
 * each ends after it starts, none overlap, and every end is still ahead
 * (compared as instants after zone resolution, 01 §0.5).
 */
export function scheduleProblem(
  schedule: readonly ScheduledGameDay[],
  now: Temporal.Instant,
): string | null {
  for (const [i, day] of schedule.entries()) {
    if (day.index !== i + 1) return "error.schedule_index";
    const start = day.startsAt.toInstant();
    const end = day.endsAt.toInstant();
    if (cmp(end, start) <= 0) return "error.schedule_day_empty";
    if (cmp(end, now) <= 0) return "error.schedule_in_past";
    const prev = schedule[i - 1];
    if (prev !== undefined && cmp(start, prev.endsAt.toInstant()) < 0) {
      return "error.schedule_overlap";
    }
  }
  return null;
}

/**
 * Indexes of days whose following rest is shorter than the recommended
 * `PT10H`. The lobby shows a warning for each ([02/04]).
 */
export function shortRests(
  schedule: readonly ScheduledGameDay[],
  recommended: Temporal.Duration = RECOMMENDED_REST_PERIOD,
): number[] {
  const short: number[] = [];
  for (const [i, day] of schedule.entries()) {
    const next = schedule[i + 1];
    if (next === undefined) break;
    const rest = day.endsAt.toInstant().until(next.startsAt.toInstant(), {
      largestUnit: "hour",
    });
    if (Temporal.Duration.compare(rest, recommended) < 0) short.push(day.index);
  }
  return short;
}
