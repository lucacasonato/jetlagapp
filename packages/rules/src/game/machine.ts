// The game lifecycle machine: lobby, active, paused, resting, ended
// (01 §2.3, §2.8, §3.7, §3.8). Run states are RULES-05.
import {
  accept,
  type ClockTick,
  type Deadline,
  type DecideContext,
  type Decision,
  type EventDraft,
  type Id,
  type Machine,
  reject,
  type Rejection,
} from "../harness.ts";
import { createVisibility } from "../visibility.ts";
import { scheduleProblem } from "./schedule.ts";
import {
  activePlayers,
  clockStateOf,
  currentDay,
  type DayStartCheck,
  type GameDayRecord,
  type GameIntent,
  type GameLifecycleEvent,
  type GameLifecycleEventType,
  gameLifecycleVisibility,
  type GameState,
  member,
  type MembershipId,
  openPause,
  type PauseRecord,
  type PinnedFix,
  type ResumePosition,
  sideOf,
} from "./state.ts";

const cmp = Temporal.Instant.compare;

export type GameMachine = Machine<GameState, GameIntent, GameLifecycleEvent>;

const visibility = createVisibility<GameLifecycleEvent>(
  gameLifecycleVisibility,
);

function draft<T extends GameLifecycleEventType>(
  type: T,
  payload: Extract<GameLifecycleEvent, { type: T }>["payload"],
): EventDraft<GameLifecycleEvent> {
  return {
    type,
    payload,
    visibility: visibility.visibilityOf(
      type,
      payload as never,
    ),
  } as EventDraft<GameLifecycleEvent>;
}

const no = (code: string, params?: Rejection["params"]) =>
  reject<GameLifecycleEvent>(code, params);

/**
 * The gate every other task's game intents pass first: nothing is accepted
 * once the game ended, or while it is paused or resting (01 §8.6).
 * Returns the rejection, or `null` when the game clock is running.
 */
export function gateGameIntent(state: GameState): Rejection | null {
  const clock = clockStateOf(state);
  if (clock === null) return { code: "error.game_not_in_progress" };
  if (clock !== "active") return { code: "error.game_paused" };
  return null;
}

/** One private `ResumePositionPinned` per active player (01 §9). */
function pinPositions(
  state: GameState,
  fixes: readonly PinnedFix[] | undefined,
): EventDraft<GameLifecycleEvent>[] {
  return activePlayers(state).map((m) =>
    draft("ResumePositionPinned", {
      membershipId: m.id,
      fixId: fixes?.find((f) => f.membershipId === m.id)?.fixId ?? null,
    })
  );
}

function markBack(
  positions: readonly ResumePosition[],
  id: MembershipId,
  at: Temporal.Instant,
): ResumePosition[] {
  return positions.map((p) =>
    p.membershipId === id && p.confirmedBackAt === null
      ? { ...p, confirmedBackAt: at }
      : p
  );
}

/** Pauser plus one member of each side (§3.7). A pauser who left is waived. */
function hasResumeQuorum(
  state: GameState,
  pause: PauseRecord,
  approvals: PauseRecord["approvals"],
  left: readonly MembershipId[],
): boolean {
  const pauserOk = left.includes(pause.pausedBy) ||
    approvals.some((a) => a.membershipId === pause.pausedBy);
  return pauserOk &&
    approvals.some((a) => a.side === "hider_team") &&
    approvals.some((a) => a.side === "seeker_side") &&
    state.status === "in_progress";
}

function plannedEnd(
  state: GameState,
  dayIndex: number,
  now: Temporal.Instant,
): Temporal.ZonedDateTime | null {
  const end = state.config.schedule.find((d) => d.index === dayIndex)?.endsAt;
  return end !== undefined && cmp(end.toInstant(), now) > 0 ? end : null;
}

function dayEnd(state: GameState): Temporal.Instant | null {
  const planned = currentDay(state)?.plannedEndAt;
  return planned === null || planned === undefined ? null : planned.toInstant();
}

function checkOpensAt(state: GameState): Temporal.Instant | null {
  if (state.dayStart === null || state.dayStart.opened) return null;
  const day = state.config.schedule.find((d) =>
    d.index === state.dayStart!.dayIndex
  );
  return day === undefined ? null : day.startsAt.toInstant();
}

function dayStartedBy(
  state: GameState,
  how: "team_confirmations" | "host",
  now: Temporal.Instant,
): EventDraft<GameLifecycleEvent> {
  const dayIndex = state.dayStart!.dayIndex;
  return draft("GameDayStarted", {
    dayIndex,
    startedBy: how,
    plannedEndAt: plannedEnd(state, dayIndex, now),
  });
}

function endDay(
  state: GameState,
  trigger: "scheduled" | "host",
  fixes?: readonly PinnedFix[],
): EventDraft<GameLifecycleEvent>[] {
  return [
    draft("GameDayEnded", { dayIndex: currentDay(state)!.index, trigger }),
    ...pinPositions(state, fixes),
  ];
}

function decide(
  state: GameState,
  intent: GameIntent | ClockTick,
  ctx: DecideContext,
): Decision<GameLifecycleEvent> {
  if (intent.type === "ClockTick") return onTick(state, intent, ctx);

  const actor = member(state, ctx.actor);
  const isSystem = ctx.actor === "system";
  const clock = clockStateOf(state);

  const needHost = (): Rejection | null =>
    actor?.isHost === true ? null : { code: "error.not_host" };
  const needPlayer = (): Rejection | null =>
    actor !== undefined && actor.role === "player" &&
      !state.leftMembers.includes(actor.id)
      ? null
      : { code: "error.not_a_player" };
  const fail = (r: Rejection | null): Decision<GameLifecycleEvent> | null =>
    r === null ? null : no(r.code, r.params);

  if (intent.type === "StartGame") {
    if (state.status !== "lobby") return no("error.game_already_started");
    const bad = fail(needHost());
    if (bad !== null) return bad;
    return startGame(state, intent.payload, ctx);
  }

  if (clock === null) return no("error.game_not_in_progress");

  switch (intent.type) {
    case "AssignHiderTeam":
    case "CompleteGame": {
      if (!isSystem) return no("error.system_only");
      if (intent.type === "CompleteGame") {
        return accept<GameLifecycleEvent>(
          draft("GameEnded", { reason: "all_runs_complete" }),
        );
      }
      if (!state.config.roster.teams.includes(intent.payload.teamId)) {
        return no("error.unknown_team");
      }
      return accept<GameLifecycleEvent>(
        draft("HiderTeamAssigned", { teamId: intent.payload.teamId }),
      );
    }

    case "AbandonGame":
      return fail(needHost()) ??
        accept<GameLifecycleEvent>(draft("GameAbandoned", {}));

    case "LeaveGame": {
      if (actor === undefined || state.leftMembers.includes(actor.id)) {
        return no("error.not_a_member");
      }
      const events = [draft("MemberLeft", { membershipId: actor.id })];
      const pause = openPause(state);
      if (
        pause !== undefined && clock === "paused" &&
        hasResumeQuorum(state, pause, pause.approvals, [
          ...state.leftMembers,
          actor.id,
        ])
      ) {
        events.push(
          draft("GameResumed", { pauseId: pause.id, via: "approvals" }),
        );
      }
      return accept<GameLifecycleEvent>(...events);
    }

    case "Pause": {
      const bad = fail(needPlayer());
      if (bad !== null) return bad;
      if (clock === "resting") return no("error.game_resting");
      if (clock === "paused") return no("error.game_already_paused");
      return accept<GameLifecycleEvent>(
        draft("GamePaused", {
          pauseId: `pause-${state.pauses.length + 1}` as Id<"Pause">,
          reason: intent.payload.reason,
          ...(intent.payload.note === undefined
            ? {}
            : { note: intent.payload.note }),
        }),
        ...pinPositions(state, intent.payload.resumeFixes),
      );
    }

    case "ApproveResume": {
      const bad = fail(needPlayer());
      if (bad !== null) return bad;
      const pause = openPause(state);
      if (clock !== "paused" || pause === undefined) {
        return no("error.game_not_paused");
      }
      if (pause.approvals.some((a) => a.membershipId === actor!.id)) {
        return no("error.already_approved");
      }
      const side = sideOf(state, actor!);
      const approvals = [...pause.approvals, {
        membershipId: actor!.id,
        side,
        at: ctx.now,
      }];
      const events = [draft("GameResumeApproved", {
        pauseId: pause.id,
        membershipId: actor!.id,
        side,
      })];
      if (hasResumeQuorum(state, pause, approvals, state.leftMembers)) {
        events.push(
          draft("GameResumed", { pauseId: pause.id, via: "approvals" }),
        );
      }
      return accept<GameLifecycleEvent>(...events);
    }

    case "ForceResume": {
      const bad = fail(needHost());
      if (bad !== null) return bad;
      const pause = openPause(state);
      if (clock !== "paused" || pause === undefined) {
        return no("error.game_not_paused");
      }
      if (intent.payload.confirmed !== true) {
        return no("error.confirmation_required");
      }
      const notApproved = activePlayers(state)
        .filter((p) => !pause.approvals.some((a) => a.membershipId === p.id))
        .map((p) => p.id);
      return accept<GameLifecycleEvent>(
        draft("GameResumeForced", {
          pauseId: pause.id,
          hostId: actor!.id,
          notApproved,
        }),
        draft("GameResumed", { pauseId: pause.id, via: "forced" }),
      );
    }

    case "ConfirmBackAtPosition": {
      const bad = fail(needPlayer());
      if (bad !== null) return bad;
      if (clock === "active") return no("error.game_not_stopped");
      const positions = openPause(state)?.resumePositions ??
        currentDay(state)?.resumePositions ?? [];
      const mine = positions.find((p) => p.membershipId === actor!.id);
      if (mine === undefined) return no("error.no_resume_position");
      if (mine.confirmedBackAt !== null) return no("error.already_confirmed");
      return accept<GameLifecycleEvent>(
        draft("PlayerBackAtPosition", { membershipId: actor!.id }),
      );
    }

    case "EndGameDay": {
      const bad = fail(needHost());
      if (bad !== null) return bad;
      if (clock === "resting") return no("error.game_resting");
      return accept<GameLifecycleEvent>(
        ...endDay(state, "host", intent.payload.resumeFixes),
      );
    }

    case "ConfirmGameDayStart": {
      const bad = fail(needPlayer());
      if (bad !== null) return bad;
      if (clock !== "resting" || state.dayStart === null) {
        return no("error.game_not_resting");
      }
      const teamId = actor!.teamId!;
      if (state.dayStart.confirmations.some((c) => c.teamId === teamId)) {
        return no("error.team_already_confirmed");
      }
      const teamsDone = new Set([
        ...state.dayStart.confirmations.map((c) => c.teamId),
        teamId,
      ]);
      const events = [draft("GameDayStartConfirmed", {
        dayIndex: state.dayStart.dayIndex,
        membershipId: actor!.id,
        teamId,
      })];
      if (state.config.roster.teams.every((t) => teamsDone.has(t))) {
        events.push(dayStartedBy(state, "team_confirmations", ctx.now));
      }
      return accept<GameLifecycleEvent>(...events);
    }

    case "HostStartGameDay": {
      const bad = fail(needHost());
      if (bad !== null) return bad;
      if (clock !== "resting" || state.dayStart === null) {
        return no("error.game_not_resting");
      }
      if (intent.payload.confirmed !== true) {
        return no("error.confirmation_required");
      }
      return accept<GameLifecycleEvent>(dayStartedBy(state, "host", ctx.now));
    }
  }
}

function startGame(
  state: GameState,
  p: Extract<GameIntent, { type: "StartGame" }>["payload"],
  ctx: DecideContext,
): Decision<GameLifecycleEvent> {
  const { roster, schedule, hardOutAt } = state.config;
  const players = roster.members.filter((m) =>
    m.role === "player" && m.teamId !== null
  );
  if (
    roster.teams.length < 2 ||
    !roster.teams.every((t) => players.some((m) => m.teamId === t))
  ) {
    return no("error.not_enough_teams");
  }
  if (
    p.hidingOrder.length !== roster.teams.length ||
    !roster.teams.every((t) => p.hidingOrder.includes(t))
  ) {
    return no("error.hiding_order_invalid");
  }
  if (hardOutAt !== null && cmp(hardOutAt.toInstant(), ctx.now) <= 0) {
    return no("error.hard_out_not_in_future");
  }
  const problem = scheduleProblem(schedule, ctx.now);
  if (problem !== null) return no(problem);
  return accept<GameLifecycleEvent>(draft("GameStarted", {
    hidingOrder: p.hidingOrder,
    rngSeedCommitment: p.rngSeedCommitment,
    plannedEndAt: plannedEnd(state, 1, ctx.now),
  }));
}

/** Fires whichever wall-clock deadline is due. A stale tick does nothing. */
function onTick(
  state: GameState,
  tick: ClockTick,
  _ctx: DecideContext,
): Decision<GameLifecycleEvent> {
  if (state.status !== "in_progress") return accept<GameLifecycleEvent>();
  const due = (at: Temporal.Instant | null) =>
    at !== null && cmp(at, tick.at) <= 0;

  const hardOut = state.config.hardOutAt?.toInstant() ?? null;
  if (due(hardOut)) {
    return accept<GameLifecycleEvent>(
      draft("HardOutReached", { runPolicy: state.config.hardOutRunPolicy }),
      draft("GameEnded", { reason: "hard_out" }),
    );
  }
  if (state.dayStart === null) {
    if (due(dayEnd(state))) {
      return accept<GameLifecycleEvent>(...endDay(state, "scheduled"));
    }
  } else if (due(checkOpensAt(state))) {
    return accept<GameLifecycleEvent>(
      draft("GameDayStartCheckOpened", { dayIndex: state.dayStart.dayIndex }),
    );
  }
  return accept<GameLifecycleEvent>();
}

function nextDeadlines(state: GameState): readonly Deadline[] {
  if (state.status !== "in_progress") return [];
  const out: Deadline[] = [];
  const hardOut = state.config.hardOutAt;
  if (hardOut !== null) {
    out.push({ at: hardOut.toInstant(), kind: "hard_out" });
  }
  if (state.dayStart === null) {
    const end = dayEnd(state);
    if (end !== null) out.push({ at: end, kind: "game_day_end" });
  } else {
    const opens = checkOpensAt(state);
    if (opens !== null) out.push({ at: opens, kind: "game_day_start_check" });
  }
  return out;
}

function updateLastPause(
  state: GameState,
  f: (p: PauseRecord) => PauseRecord,
): GameState {
  const pauses = state.pauses.slice();
  const last = pauses.length - 1;
  pauses[last] = f(pauses[last]!);
  return { ...state, pauses };
}

function updateLastDay(
  state: GameState,
  f: (d: GameDayRecord) => GameDayRecord,
): GameState {
  const days = state.days.slice();
  const last = days.length - 1;
  days[last] = f(days[last]!);
  return { ...state, days };
}

function evolve(state: GameState, event: GameLifecycleEvent): GameState {
  const at = event.at;
  switch (event.type) {
    case "GameStarted":
      return {
        ...state,
        status: "in_progress",
        startedAt: at,
        hidingOrder: event.payload.hidingOrder,
        hiderTeamId: event.payload.hidingOrder[0] ?? null,
        days: [{
          index: 1,
          startedAt: at,
          startedBy: "host",
          startConfirmations: [],
          endedAt: null,
          plannedEndAt: event.payload.plannedEndAt,
          resumePositions: [],
        }],
      };

    case "HiderTeamAssigned":
      return { ...state, hiderTeamId: event.payload.teamId };

    case "MemberLeft":
      return {
        ...state,
        leftMembers: [...state.leftMembers, event.payload.membershipId],
      };

    case "GamePaused":
      return {
        ...state,
        pauses: [...state.pauses, {
          id: event.payload.pauseId,
          reason: event.payload.reason,
          ...(event.payload.note === undefined
            ? {}
            : { note: event.payload.note }),
          pausedBy: event.actor as MembershipId,
          pausedAt: at,
          resumedAt: null,
          closedBy: null,
          approvals: [],
          forcedResumeBy: null,
          resumePositions: [],
        }],
      };

    case "ResumePositionPinned": {
      const pos: ResumePosition = {
        membershipId: event.payload.membershipId,
        fixId: event.payload.fixId,
        confirmedBackAt: null,
      };
      return openPause(state) !== undefined
        ? updateLastPause(state, (p) => ({
          ...p,
          resumePositions: [...p.resumePositions, pos],
        }))
        : updateLastDay(state, (d) => ({
          ...d,
          resumePositions: [...d.resumePositions, pos],
        }));
    }

    case "GameResumeApproved":
      return updateLastPause(state, (p) => ({
        ...p,
        approvals: [...p.approvals, {
          membershipId: event.payload.membershipId,
          side: event.payload.side,
          at,
        }],
        resumePositions: markBack(
          p.resumePositions,
          event.payload.membershipId,
          at,
        ),
      }));

    case "GameResumeForced":
      return updateLastPause(state, (p) => ({
        ...p,
        forcedResumeBy: event.payload.hostId,
      }));

    case "GameResumed":
      return updateLastPause(state, (p) => ({
        ...p,
        resumedAt: at,
        closedBy: event.payload.via,
      }));

    case "PlayerBackAtPosition": {
      const id = event.payload.membershipId;
      if (openPause(state) !== undefined) {
        return updateLastPause(state, (p) => ({
          ...p,
          resumePositions: markBack(p.resumePositions, id, at),
        }));
      }
      return state.dayStart === null ? state : updateLastDay(state, (d) => ({
        ...d,
        resumePositions: markBack(d.resumePositions, id, at),
      }));
    }

    case "GameDayEnded": {
      let next: GameState = state;
      if (openPause(next) !== undefined) {
        // A rest supersedes a pause (§2.3).
        next = updateLastPause(next, (p) => ({
          ...p,
          resumedAt: at,
          closedBy: "rest",
        }));
      }
      next = updateLastDay(next, (d) => ({
        ...d,
        endedAt: at,
        resumePositions: [],
      }));
      const dayStart: DayStartCheck = {
        dayIndex: event.payload.dayIndex + 1,
        opened: false,
        confirmations: [],
      };
      return {
        ...next,
        dayStart,
        rests: [...next.rests, {
          afterDay: event.payload.dayIndex,
          trigger: event.payload.trigger,
          startedAt: at,
          endedAt: null,
        }],
      };
    }

    case "GameDayStartCheckOpened":
      return state.dayStart === null
        ? state
        : { ...state, dayStart: { ...state.dayStart, opened: true } };

    case "GameDayStartConfirmed": {
      if (state.dayStart === null) return state;
      const next = updateLastDay(state, (d) => ({
        ...d,
        resumePositions: markBack(
          d.resumePositions,
          event.payload.membershipId,
          at,
        ),
      }));
      return {
        ...next,
        dayStart: {
          ...state.dayStart,
          opened: true,
          confirmations: [...state.dayStart.confirmations, {
            teamId: event.payload.teamId,
            membershipId: event.payload.membershipId,
            at,
          }],
        },
      };
    }

    case "GameDayStarted": {
      const rests = state.rests.slice();
      rests[rests.length - 1] = { ...rests[rests.length - 1]!, endedAt: at };
      return {
        ...state,
        rests,
        dayStart: null,
        days: [...state.days, {
          index: event.payload.dayIndex,
          startedAt: at,
          startedBy: event.payload.startedBy,
          startConfirmations: state.dayStart?.confirmations ?? [],
          endedAt: null,
          plannedEndAt: event.payload.plannedEndAt,
          resumePositions: [],
        }],
      };
    }

    case "HardOutReached":
      return state;

    case "GameEnded":
      return {
        ...state,
        status: "completed",
        endedAt: at,
        endReason: event.payload.reason,
      };

    case "GameAbandoned":
      return {
        ...state,
        status: "abandoned",
        endedAt: at,
        endReason: "abandoned",
      };
  }
}

export const gameMachine: GameMachine = { decide, evolve, nextDeadlines };
