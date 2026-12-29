// What the game shows about game days, rests and pauses (03 §8), derived from
// the viewer's folded state. Pure functions: a state, the room facts and a
// server time go in, plain data comes out. Scheduled times are
// `Temporal.ZonedDateTime` in the room's zone, events are instants, timers are
// durations (V2-4): a zone or a clock change never moves a countdown.
import {
  activeRun,
  clockStateOf,
  currentDay,
  exclusionsOf,
  type GameState,
  type MembershipId,
  openPause,
  openQuestion,
  type PauseRecord,
  type PlayState,
  remaining,
  sideOf,
  withRun,
} from "@jetlag/rules";
import type {
  FrozenClock,
  GamePauseReason,
  ResumeRequirement,
  TextContent,
  UserText,
} from "@jetlag/ui";
import { ref } from "../screens.ts";
import type { GameModel } from "./game-model.ts";
import type { RoomFacts } from "./room-facts.ts";
import { userText } from "./user-text.ts";

/** The day chip shows in the last half hour of a day. */
export const DAY_CHIP_WINDOW = Temporal.Duration.from({ minutes: 30 });
/** The hard-out chip shows in the last two hours (03 §8.5). */
export const HARD_OUT_CHIP_WINDOW = Temporal.Duration.from({ hours: 2 });

const cmp = Temporal.Instant.compare;

// -- the timers --------------------------------------------------------------

export interface DayTimerView {
  readonly kind: "dayEnd" | "hardOut";
  /** The game day, from 1. */
  readonly day: number;
  /** In the room's zone, whatever zone the scheduled value was made in. */
  readonly endsAt: Temporal.ZonedDateTime;
}

export interface TimersView {
  /** The Game tab header: every timer that is still ahead. */
  readonly header: readonly DayTimerView[];
  /** The strip chips: a day in its last 30 minutes, the hard out in its last two hours. */
  readonly chips: readonly DayTimerView[];
}

function within(
  endsAt: Temporal.ZonedDateTime,
  now: Temporal.Instant,
  window: Temporal.Duration,
): boolean {
  const left = now.until(endsAt.toInstant(), { largestUnit: "hour" });
  return Temporal.Duration.compare(
        left,
        Temporal.Duration.from({ seconds: 0 }),
      ) >
      0 &&
    Temporal.Duration.compare(left, window) <= 0;
}

/** The game day end and the hard out, as the timer and the chips show them. */
export function timersOf(
  game: GameState,
  facts: RoomFacts,
  now: Temporal.Instant,
): TimersView {
  if (game.status !== "in_progress") return { header: [], chips: [] };
  const zone = facts.settings.timeZone;
  const header: DayTimerView[] = [];
  const chips: DayTimerView[] = [];
  const day = currentDay(game);
  // During a rest the day is over: the next one has no end until it starts.
  if (
    day !== undefined && clockStateOf(game) !== "resting" &&
    day.plannedEndAt !== null && cmp(day.plannedEndAt.toInstant(), now) > 0
  ) {
    const view: DayTimerView = {
      kind: "dayEnd",
      day: day.index,
      endsAt: day.plannedEndAt.withTimeZone(zone),
    };
    header.push(view);
    if (within(view.endsAt, now, DAY_CHIP_WINDOW)) chips.push(view);
  }
  const hardOut = game.config.hardOutAt;
  if (hardOut !== null && cmp(hardOut.toInstant(), now) > 0) {
    const view: DayTimerView = {
      kind: "hardOut",
      day: day?.index ?? 1,
      endsAt: hardOut.withTimeZone(zone),
    };
    header.push(view);
    if (within(view.endsAt, now, HARD_OUT_CHIP_WINDOW)) chips.push(view);
  }
  return { header, chips };
}

// -- zones -------------------------------------------------------------------

export interface ZoneNote {
  /** The room's place name, such as "Monaco". */
  readonly room: string;
  readonly device: string;
}

/** "Europe/Zurich" is "Zurich", "America/New_York" is "New York". */
export function placeOf(zone: string): string {
  const last = zone.split("/").at(-1) ?? zone;
  return last.replaceAll("_", " ");
}

/**
 * The note that says times are the room's. It is for a device whose zone
 * differs from the room's at this instant (03 §8.6): the same zone name in
 * another spelling, or two zones that agree right now, need none.
 */
export function zoneNoteOf(
  roomZone: string,
  deviceZone: string,
  now: Temporal.Instant,
): ZoneNote | undefined {
  const room = now.toZonedDateTimeISO(roomZone);
  const device = now.toZonedDateTimeISO(deviceZone);
  if (room.offsetNanoseconds === device.offsetNanoseconds) return undefined;
  return { room: placeOf(roomZone), device: placeOf(deviceZone) };
}

// -- frozen clocks -----------------------------------------------------------

/**
 * The time left for the open question while a pause or a rest holds the game
 * clock (03 §8.1): the deadline is kept, not dropped, and resumes with the
 * game. `undefined` when the clock runs or no question waits.
 */
export function questionLeftWhileStopped(
  state: PlayState,
  now: Temporal.Instant,
): { left: Temporal.Duration; since: Temporal.Instant } | undefined {
  const clock = clockStateOf(state.game);
  if (clock !== "paused" && clock !== "resting") return undefined;
  const run = activeRun(state);
  const question = run === undefined ? undefined : openQuestion(run);
  if (run === undefined || question === undefined) return undefined;
  const left = remaining(
    "question_deadline",
    {
      startedAt: question.deadline.startedAt,
      duration: question.deadline.duration.add(question.deadline.extension),
    },
    now,
    withRun(exclusionsOf(state.game), run.exclusions),
  );
  return { left, since: stoppedSince(state.game) ?? now };
}

/** When the game clock stopped, for the pause or the rest that holds it. */
export function stoppedSince(game: GameState): Temporal.Instant | undefined {
  const clock = clockStateOf(game);
  if (clock === "resting") return game.rests.at(-1)?.startedAt;
  if (clock === "paused") return openPause(game)?.pausedAt;
  return undefined;
}

/** What is waiting for the game clock, for a pause or a rest to list. */
export function frozenClocksOf(
  model: GameModel,
  question: Temporal.Duration | undefined,
): FrozenClock[] {
  const run = model.run;
  if (run === undefined) return [];
  const out: FrozenClock[] = [];
  if (run.hiding?.remainingAtPause !== undefined) {
    out.push({
      id: "hiding",
      kind: "hidingPeriod",
      label: ref("game.frozen.hiding"),
      remaining: run.hiding.remainingAtPause,
    });
  }
  if (run.clock.state !== "notStarted" && run.clock.state !== "stopped") {
    out.push({
      id: "hider",
      kind: "generic",
      label: ref("game.frozen.hider"),
      remaining: run.clock.elapsed,
    });
  }
  if (question !== undefined) {
    out.push({
      id: "question",
      kind: "answer",
      label: ref("game.frozen.question"),
      remaining: question,
    });
  }
  if (run.move?.timer.remainingAtPause !== undefined) {
    out.push({
      id: "move",
      kind: "move",
      label: ref("game.frozen.move"),
      remaining: run.move.timer.remainingAtPause,
    });
  }
  return out;
}

// -- people ------------------------------------------------------------------

function nameOf(facts: RoomFacts, id: string): string {
  return facts.members.find((m) => m.membershipId === id)?.displayName ?? "";
}

function viewerOf(facts: RoomFacts, game: GameState) {
  const member = game.config.roster.members.find((m) => m.id === facts.viewer);
  const isPlayer = member !== undefined && member.role === "player" &&
    member.teamId !== null && !game.leftMembers.includes(member.id);
  return { member, isPlayer };
}

// -- a rest ------------------------------------------------------------------

export interface RestLineView {
  readonly id: string;
  readonly team: TextContent;
  readonly confirmedBy?: TextContent | undefined;
  /** The viewer's own team. */
  readonly mine: boolean;
}

export interface RestView {
  /** The day that ended. */
  readonly day: number;
  readonly startedAt: Temporal.Instant;
  /** The next day's scheduled start, if the schedule has one. */
  readonly nextStart: Temporal.ZonedDateTime | undefined;
  readonly lines: readonly RestLineView[];
  /** The viewer confirmed for their team. */
  readonly inPosition: boolean;
  /** The viewer may confirm: a player whose team has not. */
  readonly canConfirm: boolean;
  readonly host: boolean;
  /** What a host start skips, in words: the teams that have not confirmed. */
  readonly skipped: readonly TextContent[];
  readonly clocks: readonly FrozenClock[];
}

/** "Earlier than scheduled", for a host start before the next day's time. */
export function earlySkip(
  nextStart: Temporal.ZonedDateTime | undefined,
  now: Temporal.Instant,
): TextContent | undefined {
  if (nextStart === undefined || cmp(now, nextStart.toInstant()) >= 0) {
    return undefined;
  }
  return ref("game.rest.skip.early", {
    early: now.until(nextStart.toInstant(), {
      largestUnit: "hour",
      smallestUnit: "minute",
      roundingMode: "ceil",
    }),
  });
}

/** Names the pause or the rest that holds the game clock, for its takeover. */
export function stoppedKey(game: GameState): string | undefined {
  const clock = clockStateOf(game);
  if (clock === "resting") return `rest:${game.rests.length}`;
  if (clock === "paused") return `pause:${openPause(game)?.id ?? ""}`;
  return undefined;
}

/** The rest overlay's facts, or `undefined` outside a rest. */
export function restOf(
  state: PlayState,
  facts: RoomFacts,
  model: GameModel,
  question: Temporal.Duration | undefined,
): RestView | undefined {
  const game = state.game;
  if (clockStateOf(game) !== "resting" || game.dayStart === null) {
    return undefined;
  }
  const rest = game.rests.at(-1);
  if (rest === undefined) return undefined;
  const check = game.dayStart;
  const { member, isPlayer } = viewerOf(facts, game);
  const zone = facts.settings.timeZone;
  const scheduled = game.config.schedule.find((d) =>
    d.index === check.dayIndex
  );
  const nextStart = scheduled?.startsAt.withTimeZone(zone);
  const teamName = (id: string) =>
    facts.teams.find((t) => t.id === id)?.name ?? "";
  const lines = game.config.roster.teams.map((team): RestLineView => {
    const confirmation = check.confirmations.find((c) => c.teamId === team);
    return {
      id: team,
      team: userText(teamName(team)),
      mine: member?.teamId === team,
      confirmedBy: confirmation === undefined
        ? undefined
        : userText(nameOf(facts, confirmation.membershipId)),
    };
  });
  const teamConfirmed = member?.teamId != null &&
    check.confirmations.some((c) => c.teamId === member.teamId);
  const skipped: TextContent[] = lines.filter((l) =>
    l.confirmedBy === undefined
  ).map((l) => ref("game.rest.skip.team", { team: teamName(l.id) }));
  return {
    day: rest.afterDay,
    startedAt: rest.startedAt,
    nextStart,
    lines,
    inPosition: check.confirmations.some((c) =>
      c.membershipId === facts.viewer
    ),
    canConfirm: isPlayer && !teamConfirmed,
    host: member?.isHost === true,
    skipped,
    clocks: frozenClocksOf(model, question),
  };
}

// -- a pause -----------------------------------------------------------------

export interface PauseView {
  readonly id: string;
  readonly reason: GamePauseReason;
  readonly note: UserText | undefined;
  readonly pausedBy: UserText;
  readonly pausedAt: Temporal.Instant;
  readonly requirements: readonly ResumeRequirement[];
  /** The viewer said they are in position. */
  readonly approved: boolean;
  /** The viewer may say it: a player who has not. */
  readonly canApprove: boolean;
  readonly host: boolean;
  readonly clocks: readonly FrozenClock[];
}

/** "Resume needs": the one who paused and one of each side (03 §8.4). */
export function resumeRequirementsOf(
  game: GameState,
  pause: PauseRecord,
  facts: RoomFacts,
): ResumeRequirement[] {
  const approved = (id: MembershipId) =>
    pause.approvals.some((a) => a.membershipId === id);
  const pauserGone = game.leftMembers.includes(pause.pausedBy);
  const out: ResumeRequirement[] = [{
    id: "pauser",
    label: ref("game.pause.need.pauser", {
      name: nameOf(facts, pause.pausedBy),
    }),
    done: pauserGone || approved(pause.pausedBy),
  }];
  const players = game.config.roster.members.filter((m) =>
    m.role === "player" && m.teamId !== null &&
    !game.leftMembers.includes(m.id)
  );
  for (const side of ["hider_team", "seeker_side"] as const) {
    const first = pause.approvals.find((a) => a.side === side);
    const members = players.filter((m) => sideOf(game, m) === side);
    out.push({
      id: side,
      label: ref(
        side === "hider_team"
          ? "game.pause.need.hiders"
          : "game.pause.need.seekers",
      ),
      done: first !== undefined,
      detail: first !== undefined
        ? userText(nameOf(facts, first.membershipId))
        : members.length === 0
        ? undefined
        : ref("game.pause.need.anyOf", {
          names: members.map((m) => nameOf(facts, m.id)).join(", "),
        }),
    });
  }
  return out;
}

/** The overlay's facts, or `undefined` unless the game is paused (and not resting). */
export function pauseOf(
  state: PlayState,
  facts: RoomFacts,
  model: GameModel,
  question: Temporal.Duration | undefined,
): PauseView | undefined {
  const game = state.game;
  if (clockStateOf(game) !== "paused") return undefined;
  const pause = openPause(game);
  if (pause === undefined) return undefined;
  const { member, isPlayer } = viewerOf(facts, game);
  const approved = pause.approvals.some((a) => a.membershipId === facts.viewer);
  return {
    id: pause.id,
    reason: pause.reason,
    note: pause.note === undefined ? undefined : userText(pause.note),
    pausedBy: userText(nameOf(facts, pause.pausedBy)),
    pausedAt: pause.pausedAt,
    requirements: resumeRequirementsOf(game, pause, facts),
    approved,
    canApprove: isPlayer && !approved,
    host: member?.isHost === true,
    clocks: frozenClocksOf(model, question),
  };
}

// -- the pause log -----------------------------------------------------------

export interface PauseLogEntry {
  readonly id: string;
  readonly name: TextContent;
  readonly reason: GamePauseReason;
  readonly note: TextContent | undefined;
  readonly at: Temporal.Instant;
  /** How long it lasted. Absent while it is open. */
  readonly length: Temporal.Duration | undefined;
}

/** Every pause of the game, newest first: who, why and for how long (03 §8.4). */
export function pauseLogOf(
  game: GameState,
  facts: RoomFacts,
): PauseLogEntry[] {
  return game.pauses.map((p) => ({
    id: p.id,
    name: userText(nameOf(facts, p.pausedBy)),
    reason: p.reason,
    note: p.note === undefined ? undefined : userText(p.note),
    at: p.pausedAt,
    length: p.resumedAt === null
      ? undefined
      : p.pausedAt.until(p.resumedAt, { largestUnit: "hour" }),
  })).reverse();
}

// -- a pause that has not arrived --------------------------------------------

/** How long a pause may wait for the server before the player is told. */
export const PAUSE_PATIENCE = Temporal.Duration.from({ seconds: 8 });

export type PauseDelivery = "idle" | "sending" | "notDelivered" | "rejected";

interface PauseRecordLike {
  readonly type: string;
  readonly status: string;
  readonly createdAt: string;
  readonly attempts: number;
}

/**
 * What the pause button shows. The game keeps running until the server has the
 * pause (03 §8.4), so a pause that waits is said to be not delivered once it
 * has waited `PAUSE_PATIENCE`, or when a try has already failed.
 */
export function pauseDeliveryOf(
  records: readonly PauseRecordLike[],
  paused: boolean,
  now: Temporal.Instant,
): PauseDelivery {
  if (paused) return "idle";
  const last = records.filter((r) => r.type === "Pause").at(-1);
  if (last === undefined) return "idle";
  if (last.status === "rejected") return "rejected";
  if (last.status !== "queued" && last.status !== "sending") return "idle";
  const waited = Temporal.Instant.from(last.createdAt).until(now);
  const long = Temporal.Duration.compare(waited, PAUSE_PATIENCE) >= 0;
  return long || last.attempts > 0 ? "notDelivered" : "sending";
}
