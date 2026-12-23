// The deploy gate's question: is anything about to happen that a restart
// would hurt? (05 §10.4 step 1.) It reads the pending deadlines of the loaded
// games and reports the ones that are close and matter to a player.
import type { Deadline } from "@jetlag/rules";
import { minutes } from "@jetlag/time";
import type { DeployPending, MeasuredOutage } from "./state.ts";

/** Default look-ahead for a critical window. */
export const CRITICAL_LOOKAHEAD: Temporal.Duration = minutes(3);

/**
 * Deadline kinds a restart in their window would hurt, and how far ahead each
 * counts. Answer deadlines count from 2 min out (05 §10.4), the others from
 * 3 min.
 *
 * TODO(RULES-*): the Sniper window and the Long Shot guess, once the powerups
 * and curses publish deadlines under their own kinds.
 */
export const CRITICAL_KINDS: Readonly<Record<string, Temporal.Duration>> = {
  question_deadline: minutes(2),
  hiding_period_end: CRITICAL_LOOKAHEAD,
  game_day_start_check: CRITICAL_LOOKAHEAD,
  curse_hangman_final_wait: CRITICAL_LOOKAHEAD,
  move_end: CRITICAL_LOOKAHEAD,
};

export interface CriticalWindow {
  gameId: string;
  kind: string;
  at: Temporal.Instant;
}

export interface DeployReadiness {
  /** True when no game has a critical window. */
  quiet: boolean;
  checkedAt: Temporal.Instant;
  /** Critical windows, soonest first. */
  critical: CriticalWindow[];
  /** Loaded games checked. */
  games: number;
}

/** What the gate needs of a game: its id and pending deadlines. */
export interface DeadlineSource {
  readonly gameId: string;
  deadlines(): Deadline[];
}

/**
 * A deadline is critical if its kind is listed, it is not past, and it falls
 * within the kind's look-ahead. Overdue deadlines are not: the actor fires
 * them at once.
 */
export function deployReadiness(
  games: Iterable<DeadlineSource>,
  now: Temporal.Instant,
): DeployReadiness {
  const critical: CriticalWindow[] = [];
  let count = 0;
  for (const game of games) {
    count++;
    for (const d of game.deadlines()) {
      const ahead = CRITICAL_KINDS[d.kind];
      if (ahead === undefined) continue;
      if (Temporal.Instant.compare(d.at, now) < 0) continue;
      if (Temporal.Instant.compare(d.at, now.add(ahead)) > 0) continue;
      critical.push({ gameId: game.gameId, kind: d.kind, at: d.at });
    }
  }
  critical.sort((a, b) => Temporal.Instant.compare(a.at, b.at));
  return {
    quiet: critical.length === 0,
    checkedAt: now,
    critical,
    games: count,
  };
}

const wire = (t: Temporal.Instant) => t.toString({ fractionalSecondDigits: 3 });

/**
 * The JSON of `GET /admin/deploy-readiness`: the report, whether the server
 * is already draining, the announced deploy and the last measured outage,
 * with instants in the wire format of 05 §2.6.
 */
export function readinessJson(
  report: DeployReadiness,
  extra: {
    draining: boolean;
    pending?: DeployPending | undefined;
    lastOutage?: MeasuredOutage | undefined;
  },
) {
  const { pending, lastOutage } = extra;
  return {
    quiet: report.quiet,
    checkedAt: wire(report.checkedAt),
    games: report.games,
    critical: report.critical.map((c) => ({ ...c, at: wire(c.at) })),
    draining: extra.draining,
    ...(pending && {
      pending: {
        expectedAt: wire(pending.expectedAt),
        expectedDowntime: pending.expectedDowntime.toString(),
      },
    }),
    ...(lastOutage && {
      lastOutage: {
        from: wire(lastOutage.from),
        readyAt: wire(lastOutage.readyAt),
        outage: lastOutage.outage.toString(),
        boot: lastOutage.boot.toString(),
      },
    }),
  };
}
