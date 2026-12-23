// Winner and ties (01 §7.3). Pure.
//
// A team's score is its best run, not the sum (D2). Ties are to the second:
// the totals are whole seconds. The second-best run breaks a tie, and if that
// is equal too, the win is shared.
import { ZERO } from "@jetlag/time";
import type { TeamId } from "../game/state.ts";

/** What one run is worth to its hiding team. */
export interface RunResult {
  teamId: TeamId;
  /** `did_not_hide` scores `PT0S` (E-37). A voided run is not a result. */
  total: Temporal.Duration;
}

export interface TeamStanding {
  teamId: TeamId;
  /** The team's totals, best first. */
  totals: readonly Temporal.Duration[];
  best: Temporal.Duration;
  /** `PT0S` when the team has no second run. */
  second: Temporal.Duration;
  /** 1-based. Teams that tie share a rank. */
  rank: number;
}

export interface Standings {
  teams: readonly TeamStanding[];
  /** Every team of rank 1. More than one means a shared win. */
  winners: readonly TeamId[];
}

const cmp = Temporal.Duration.compare;

/**
 * Ranks the teams. `teams` lists every team so that one without a result
 * still ranks, last, with `PT0S`.
 */
export function rankTeams(
  teams: readonly TeamId[],
  results: readonly RunResult[],
): Standings {
  const rows = teams.map((teamId) => {
    const totals = results.filter((r) => r.teamId === teamId)
      .map((r) => r.total)
      .sort((a, b) => cmp(b, a));
    return {
      teamId,
      totals,
      best: totals[0] ?? ZERO,
      second: totals[1] ?? ZERO,
    };
  });
  const order = (
    a: { best: Temporal.Duration; second: Temporal.Duration },
    b: { best: Temporal.Duration; second: Temporal.Duration },
  ) => cmp(b.best, a.best) || cmp(b.second, a.second);
  rows.sort(order);
  const ranked: TeamStanding[] = [];
  rows.forEach((row, i) => {
    const prev = ranked[i - 1];
    const tied = prev !== undefined && order(prev, row) === 0;
    ranked.push({ ...row, rank: tied ? prev.rank : i + 1 });
  });
  return {
    teams: ranked,
    winners: ranked.filter((t) => t.rank === 1).map((t) => t.teamId),
  };
}

/** Whether the top two differ by less than a minute: show seconds (§7.3). */
export function showSeconds(standings: Standings): boolean {
  const [first, second] = standings.teams;
  if (first === undefined || second === undefined) return false;
  const gap = first.best.subtract(second.best);
  return cmp(gap, Temporal.Duration.from({ minutes: 1 })) < 0;
}
