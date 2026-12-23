// Who may send a position and who may see it (01 §9, 02 §6, 05 §8.2).
//
// Everything here is a pure function of `LocationFacts`, a snapshot of the
// game as the location pipeline needs it. The service reads the facts fresh
// for every batch, so a pause or a new run takes effect at once.
//
// The rules in short (D6):
//   - Positions are shared only while the game clock runs and a run is on
//     (hiding period, seeking, found claim open). Not in a pause, a rest
//     period, planning or after the run.
//   - Seekers' positions go to the seeker side, spectators and the hider team.
//     When Untethered Spirit reversed the tracker, the hider team no longer
//     gets them.
//   - The hider team's positions go to the hider team only. Seekers and
//     spectators get them when the tracker is reversed. Nothing is shared
//     live after the run, so the end-of-run reveal needs no rule here.
//   - During the Move window nothing is sent to anyone. The server still takes
//     the fixes.
import {
  activeRun,
  currentRun,
  FIX_MAX_ACCURACY_METERS,
  FIX_MAX_AGE,
  type GameState,
  type Interval,
  NO_REVEALS,
  type PlayState,
  type RevealState,
  type RosterMember,
  type RunPhase,
  type Side,
  sideOf,
} from "@jetlag/rules";
import type { View } from "@jetlag/api/realtime";

export { FIX_MAX_ACCURACY_METERS, FIX_MAX_AGE };

/** The run as the location pipeline sees it. */
export interface RunLocationFacts {
  phase: RunPhase;
  /** Fixes older than this belong to planning or to an earlier run. */
  hidingPeriodStartedAt: Temporal.Instant | null;
  endedAt: Temporal.Instant | null;
  moveWindows: readonly Interval[];
  /** Untethered Spirit reversed the tracker (01 §9). */
  trackerReversed: boolean;
}

export interface LocationFacts {
  game: GameState;
  /** The run in progress, or the last one. `null` before the first run. */
  run: RunLocationFacts | null;
}

/** Facts of a game that only has the lifecycle state: nobody shares. */
export function factsOfGame(game: GameState): LocationFacts {
  return { game, run: null };
}

/** Facts of a game with runs. `reveals` is what `GameDefinition.revealState` says. */
export function factsOfPlay(
  play: PlayState,
  reveals: RevealState = NO_REVEALS,
): LocationFacts {
  const run = activeRun(play) ?? currentRun(play);
  return {
    game: play.game,
    run: run === undefined ? null : {
      phase: run.phase,
      hidingPeriodStartedAt: run.hidingPeriodStartedAt,
      endedAt: run.endedAt,
      moveWindows: run.exclusions.moveWindows,
      trackerReversed: reveals.trackerReversedRuns.has(run.id),
    },
  };
}

/** Phases in which positions are shared. */
const SHARING_PHASES: ReadonlySet<RunPhase> = new Set([
  "hiding_period",
  "seeking",
  "found_pending",
]);

const within = (at: Temporal.Instant, i: Interval): boolean =>
  Temporal.Instant.compare(at, i.start) >= 0 &&
  (i.end === null || Temporal.Instant.compare(at, i.end) < 0);

/** A player who has not left. Spectators and left members never share. */
export function playerOf(
  facts: LocationFacts,
  membership: string,
): RosterMember | undefined {
  const member = facts.game.config.roster.members.find((m) =>
    m.id === membership
  );
  if (
    member === undefined || member.role !== "player" || member.teamId === null
  ) return undefined;
  return facts.game.leftMembers.includes(member.id) ? undefined : member;
}

/**
 * Whether players share their position right now: the clock runs and a run is
 * on. This is what the sampling profile says (02 §6.1): `false` is `paused`,
 * `rest` or `off`.
 */
export function sharingNow(facts: LocationFacts): boolean {
  const { game, run } = facts;
  if (game.status !== "in_progress") return false;
  if (game.dayStart !== null) return false;
  const pause = game.pauses.at(-1);
  if (pause !== undefined && pause.resumedAt === null) return false;
  return run !== null && SHARING_PHASES.has(run.phase);
}

/**
 * Whether a fix captured at `at` may be kept: inside the current run, outside
 * every pause and rest period. A fix that waited in a phone's queue through a
 * pause is judged by when it was taken, not by when it arrived.
 */
export function sharingAt(facts: LocationFacts, at: Temporal.Instant): boolean {
  const { game, run } = facts;
  if (run === null || run.hidingPeriodStartedAt === null) return false;
  if (Temporal.Instant.compare(at, run.hidingPeriodStartedAt) < 0) return false;
  if (run.endedAt !== null && Temporal.Instant.compare(at, run.endedAt) > 0) {
    return false;
  }
  for (const pause of game.pauses) {
    if (within(at, { start: pause.pausedAt, end: pause.resumedAt })) {
      return false;
    }
  }
  for (const rest of game.rests) {
    if (within(at, { start: rest.startedAt, end: rest.endedAt })) return false;
  }
  return true;
}

/** A Move window is open at `at`. */
export function inMoveWindow(
  facts: LocationFacts,
  at: Temporal.Instant,
): boolean {
  return facts.run?.moveWindows.some((i) => within(at, i)) ?? false;
}

/**
 * The views that may see a fix of `member` captured at `at`. Empty when
 * nobody may: a pause, a rest period, the Move window, or no run.
 */
export function locationAudience(
  facts: LocationFacts,
  member: RosterMember,
  at: Temporal.Instant,
  now: Temporal.Instant,
): readonly View[] {
  const { run } = facts;
  if (run === null) return [];
  const live = sharingNow(facts) && sharingAt(facts, at) &&
    !inMoveWindow(facts, now) && !inMoveWindow(facts, at);
  if (!live) return [];
  const side: Side = sideOf(facts.game, member);
  if (side === "hider_team") {
    return run.trackerReversed
      ? ["hider_team", "seeker_side", "spectator"]
      : ["hider_team"];
  }
  return run.trackerReversed
    ? ["seeker_side", "spectator"]
    : ["seeker_side", "spectator", "hider_team"];
}
