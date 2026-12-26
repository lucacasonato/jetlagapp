// What the game shell shows, derived from the viewer's folded state (03 §2.7,
// §5.2). Pure functions: a state, the viewer and a server time go in, plain
// data comes out. The state is what this viewer's streams carried (CLI-04b),
// so a seeker's state holds no station and no hider zone, and nothing here can
// show what the viewer was not sent.
import {
  activeRun,
  clockStateOf,
  currentRun,
  deadlineAt,
  DECLARE_STATION_GRACE,
  exclusionsOf,
  hiderClock,
  isFinal,
  openQuestion,
  type PlayState,
  remaining,
  type RunPhase,
  type RunRecord,
  sideOf,
  withRun,
} from "@jetlag/rules";
import type { ThirdTab } from "../screens.ts";

export type ViewerRole = "hider" | "seeker" | "spectator";

/** The phase the role banner names (04 §5.4). */
export type BannerPhase =
  | "hidingPeriod"
  | "betweenRuns"
  | "seeking"
  | "endGame"
  | "paused"
  | "move";

/** A countdown on the game clock. A paused one carries what is left. */
export interface GameTimer {
  readonly deadline: Temporal.Instant;
  readonly startedAt: Temporal.Instant;
  /** Set while the game clock is stopped. */
  readonly remainingAtPause?: Temporal.Duration | undefined;
  readonly pausedAt?: Temporal.Instant | undefined;
}

/** The hider clock as the run clock shows it (V2-3: from seeking start). */
export interface RunClockView {
  readonly state: "notStarted" | "running" | "paused" | "stopped";
  readonly elapsed: Temporal.Duration;
  readonly runningSince?: Temporal.Instant | undefined;
}

/** An open Move window (G32, 03 §5.8). The original station is public. */
export interface MoveView {
  readonly originalStation: string;
  readonly timer: GameTimer;
  /** The new station the hider declared so far. Only the hider team's state has it. */
  readonly declared: string | null;
}

export interface RunView {
  readonly id: string;
  readonly index: number;
  readonly count: number;
  readonly phase: RunPhase;
  readonly hiderTeamId: string;
  /** The hiding period's end, while it runs. */
  readonly hiding?: GameTimer | undefined;
  /** The hider has not confirmed a station: seekers wait, the hider is asked. */
  readonly stationOpen: boolean;
  /** Seekers may ask anyway after this (01 E-1). */
  readonly confirmUntil?: Temporal.Instant | undefined;
  /** A zone exists: the station is locked (hider side and seekers alike). */
  readonly zoneLocked: boolean;
  /** The declared station. Only the hider team's state has it. */
  readonly station: string | null;
  readonly paused: boolean;
  readonly clock: RunClockView;
  /** The Move window, while it is open. The seekers are frozen. */
  readonly move?: MoveView | undefined;
}

export interface GameModel {
  readonly gameId: string;
  readonly role: ViewerRole;
  readonly status: PlayState["game"]["status"];
  readonly run?: RunView | undefined;
  /** Which tab sits third (03 §1.1). */
  readonly third: ThirdTab;
  readonly banner: BannerPhase;
  readonly clock: "active" | "paused" | "resting" | null;
}

export interface ViewerFacts {
  readonly membershipId: string;
  /** The server's word for the role, once `/view` was loaded. */
  readonly role?: ViewerRole | undefined;
}

/**
 * A viewer's streams start at the run for the hider team, so the events that
 * made the game start may not be in them. The server's `/view` says the game
 * is in progress, and the clocks need that to run.
 */
export function playing(
  state: PlayState,
  status: PlayState["game"]["status"] | undefined,
): PlayState {
  return status === "in_progress" && state.game.status === "lobby"
    ? { ...state, game: { ...state.game, status } }
    : state;
}

/**
 * The role of a member in the run (03 §2.8). The roster says which team the
 * viewer is on and the last run says which team hides, so the role follows
 * each run without asking the server again. Before any run, the server's word
 * from `/view` is what there is.
 */
export function roleOf(
  state: PlayState,
  facts: ViewerFacts,
): ViewerRole {
  const member = state.game.config.roster.members.find((m) =>
    m.id === facts.membershipId
  );
  if (member === undefined || member.role === "spectator") return "spectator";
  const run = currentRun(state);
  if (run !== undefined && member.teamId !== null) {
    return member.teamId === run.hiderTeamId ? "hider" : "seeker";
  }
  if (facts.role !== undefined) return facts.role;
  return sideOf(state.game, member) === "hider_team" ? "hider" : "seeker";
}

const zero = () => Temporal.Duration.from({ seconds: 0 });

function hidingTimer(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): GameTimer | undefined {
  if (
    run.phase !== "hiding_period" || run.hidingPeriodStartedAt === null ||
    run.hidingPeriod === null
  ) return undefined;
  const timer = {
    startedAt: run.hidingPeriodStartedAt,
    duration: run.hidingPeriod,
  };
  const ex = exclusionsOf(state.game);
  const left = remaining("hiding_period", timer, now, ex);
  const clock = clockStateOf(state.game);
  if (clock !== null && clock !== "active") {
    const since = [...state.game.pauses, ...state.game.rests].map((p) =>
      "pausedAt" in p ? p.pausedAt : p.startedAt
    ).at(-1);
    return {
      deadline: now.add(left),
      startedAt: timer.startedAt,
      remainingAtPause: left,
      pausedAt: since ?? now,
    };
  }
  return { deadline: now.add(left), startedAt: timer.startedAt };
}

function moveOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): MoveView | undefined {
  const move = run.move;
  if (move === null) return undefined;
  const left = remaining(
    "move_window",
    { startedAt: move.startedAt, duration: move.duration },
    now,
    exclusionsOf(state.game),
  );
  const clock = clockStateOf(state.game);
  const frozen = clock !== null && clock !== "active";
  const since = [...state.game.pauses, ...state.game.rests].map((p) =>
    "pausedAt" in p ? p.pausedAt : p.startedAt
  ).at(-1);
  return {
    originalStation: move.originalStation,
    declared: move.declared,
    timer: frozen
      ? {
        deadline: now.add(left),
        startedAt: move.startedAt,
        remainingAtPause: left,
        pausedAt: since ?? now,
      }
      : { deadline: now.add(left), startedAt: move.startedAt },
  };
}

function runClockOf(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
): RunClockView {
  if (run.seekingStartedAt === null) {
    return { state: "notStarted", elapsed: zero() };
  }
  const ex = withRun(exclusionsOf(state.game), run.exclusions);
  const elapsed = hiderClock(run, now, ex);
  if (run.stoppedAt !== null) return { state: "stopped", elapsed };
  const open = clockStateOf(state.game) !== "active" ||
    ex.move_window.some((i) => i.end === null) ||
    ex.overdue_question.some((i) => i.end === null);
  return open
    ? { state: "paused", elapsed }
    : { state: "running", elapsed, runningSince: now };
}

function runView(
  state: PlayState,
  run: RunRecord,
  now: Temporal.Instant,
  confirmed: boolean,
  count: number,
): RunView {
  // A Move window that ended without a station leaves the hider owing one.
  const stationOpen = run.phase === "seeking" &&
    (!confirmed || run.moveStationDue);
  const clock = clockStateOf(state.game);
  return {
    id: run.id,
    index: run.index,
    count,
    phase: run.phase,
    hiderTeamId: run.hiderTeamId,
    hiding: hidingTimer(state, run, now),
    stationOpen,
    confirmUntil: stationOpen && !confirmed && run.seekingStartedAt !== null
      ? run.seekingStartedAt.add(DECLARE_STATION_GRACE)
      : undefined,
    zoneLocked: confirmed,
    station: run.station,
    paused: clock === "paused" || clock === "resting",
    clock: runClockOf(state, run, now),
    move: moveOf(state, run, now),
  };
}

/**
 * The third tab follows the role and the phase. The first run has no planning
 * wait, so its planning still shows the role's tab. Between runs and after the
 * game it is Next run.
 */
export function thirdTabFor(
  role: ViewerRole,
  run: RunRecord | undefined,
): ThirdTab {
  if (run === undefined) return "nextRun";
  if (run.phase === "planning" && run.index > 0) return "nextRun";
  return role === "hider" ? "hand" : "questions";
}

function bannerFor(
  run: RunRecord | undefined,
  paused: boolean,
  announced: boolean,
): BannerPhase {
  if (paused) return "paused";
  if (run === undefined) return "seeking";
  // The planning break of a later run is not the hiding period yet.
  if (run.phase === "planning" && run.index > 0) return "betweenRuns";
  if (run.move !== null) return "move";
  if (run.phase === "hiding_period" || run.phase === "planning") {
    return "hidingPeriod";
  }
  return run.endGame === null && !announced ? "seeking" : "endGame";
}

/**
 * `confirmed` is whether a zone event reached this viewer. A seeker's state
 * has no zone record (the event is redacted), so the stream tells.
 */
export function deriveGame(
  state: PlayState,
  facts: ViewerFacts,
  now: Temporal.Instant,
  options: {
    gameId: string;
    /** How many runs the game has: the teams that hide, times the rotations. */
    runCount: number;
    zoneConfirmed: (runId: string) => boolean;
    /** The room announced the end game to the seekers (their state has no record of it). */
    endGameAnnounced?: (runId: string) => boolean;
  },
): GameModel {
  const role = roleOf(state, facts);
  const run = activeRun(state) ?? undefined;
  const last = currentRun(state);
  const shown = run ?? (last !== undefined && isFinal(last) ? undefined : last);
  const clock = clockStateOf(state.game);
  const paused = clock === "paused" || clock === "resting";
  const confirmed = shown === undefined
    ? false
    : shown.zones.length > 0 || options.zoneConfirmed(shown.id);
  return {
    gameId: options.gameId,
    role,
    status: state.game.status,
    run: shown === undefined
      ? undefined
      : runView(state, shown, now, confirmed, options.runCount),
    third: thirdTabFor(role, run),
    banner: bannerFor(
      shown,
      paused,
      shown !== undefined && options.endGameAnnounced?.(shown.id) === true,
    ),
    clock,
  };
}

/** The question that waits for its answer, with its deadline on the game clock. */
export function pendingQuestion(
  state: PlayState,
):
  | { id: string; category: string; deadline: Temporal.Instant | null }
  | undefined {
  const run = activeRun(state);
  if (run === undefined) return undefined;
  const question = openQuestion(run);
  if (question === undefined) return undefined;
  return {
    id: question.id,
    category: question.category,
    deadline: deadlineAt(state, run, question),
  };
}
