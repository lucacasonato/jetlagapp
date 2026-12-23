// Game state, events and intents for the game lifecycle (01 §1.3, §2.3, §2.8).
import type { DomainEvent, Id, Intent } from "../harness.ts";
import { defineVisibility } from "../visibility.ts";
import type { Exclusions, Interval } from "./clocks.ts";

export type TeamId = Id<"Team">;
export type MembershipId = Id<"Membership">;

/** The hider team, or everyone else. */
export type Side = "hider_team" | "seeker_side";

export type PauseReason = "safety" | "comfort" | "technical" | "other";

/** What the room says to do with a run in progress at the hard-out (§3.8). */
export type HardOutRunPolicy = "score_as_found" | "void_run";

export interface RosterMember {
  id: MembershipId;
  teamId: TeamId | null;
  role: "player" | "spectator";
  isHost: boolean;
}

/** Teams and members at game start. Lobby changes are not part of this task. */
export interface Roster {
  teams: readonly TeamId[];
  members: readonly RosterMember[];
}

export interface ScheduledGameDay {
  /** 1-based: Day 1, Day 2, ... */
  index: number;
  startsAt: Temporal.ZonedDateTime;
  endsAt: Temporal.ZonedDateTime;
}

/** The room facts the game lifecycle needs. Frozen when the game exists. */
export interface GameConfig {
  roster: Roster;
  /** IANA id. Only for display; schedule times already carry a zone. */
  timeZone: string;
  schedule: readonly ScheduledGameDay[];
  hardOutAt: Temporal.ZonedDateTime | null;
  hardOutRunPolicy: HardOutRunPolicy;
}

/** A player's position when the clock stopped. The fix itself is pinned elsewhere. */
export interface ResumePosition {
  membershipId: MembershipId;
  fixId: Id<"Fix"> | null;
  confirmedBackAt: Temporal.Instant | null;
}

export interface ResumeApproval {
  membershipId: MembershipId;
  side: Side;
  at: Temporal.Instant;
}

export interface PauseRecord {
  id: Id<"Pause">;
  reason: PauseReason;
  note?: string;
  pausedBy: MembershipId;
  pausedAt: Temporal.Instant;
  /** `null` while paused. */
  resumedAt: Temporal.Instant | null;
  closedBy: "approvals" | "forced" | "rest" | null;
  approvals: readonly ResumeApproval[];
  forcedResumeBy: MembershipId | null;
  resumePositions: readonly ResumePosition[];
}

export interface RestRecord {
  /** The game day that ended. */
  afterDay: number;
  trigger: "scheduled" | "host";
  startedAt: Temporal.Instant;
  endedAt: Temporal.Instant | null;
}

export interface DayStartConfirmation {
  teamId: TeamId;
  membershipId: MembershipId;
  at: Temporal.Instant;
}

export interface GameDayRecord {
  index: number;
  startedAt: Temporal.Instant;
  startedBy: "team_confirmations" | "host";
  startConfirmations: readonly DayStartConfirmation[];
  endedAt: Temporal.Instant | null;
  plannedEndAt: Temporal.ZonedDateTime | null;
  resumePositions: readonly ResumePosition[];
}

/** The open check while the game rests. Present exactly while resting. */
export interface DayStartCheck {
  /** The day that is about to start. */
  dayIndex: number;
  /** Opened by the scheduled start or the first confirmation. */
  opened: boolean;
  confirmations: readonly DayStartConfirmation[];
}

export type GameStatus = "lobby" | "in_progress" | "completed" | "abandoned";
export type ClockState = "active" | "paused" | "resting";
export type EndReason = "all_runs_complete" | "hard_out" | "abandoned";

export interface GameState {
  config: GameConfig;
  status: GameStatus;
  startedAt: Temporal.Instant | null;
  endedAt: Temporal.Instant | null;
  endReason: EndReason | null;
  hidingOrder: readonly TeamId[];
  /** The side split. Set by the run machine (RULES-05) as runs change. */
  hiderTeamId: TeamId | null;
  leftMembers: readonly MembershipId[];
  pauses: readonly PauseRecord[];
  rests: readonly RestRecord[];
  days: readonly GameDayRecord[];
  dayStart: DayStartCheck | null;
}

export function initialGameState(config: GameConfig): GameState {
  return {
    config,
    status: "lobby",
    startedAt: null,
    endedAt: null,
    endReason: null,
    hidingOrder: [],
    hiderTeamId: null,
    leftMembers: [],
    pauses: [],
    rests: [],
    days: [],
    dayStart: null,
  };
}

export function member(
  state: GameState,
  id: unknown,
): RosterMember | undefined {
  return state.config.roster.members.find((m) => m.id === id);
}

/** A player (not a spectator) who has not left. */
export function activePlayers(state: GameState): RosterMember[] {
  return state.config.roster.members.filter(
    (m) =>
      m.role === "player" && m.teamId !== null &&
      !state.leftMembers.includes(m.id),
  );
}

export function sideOf(state: GameState, m: RosterMember): Side {
  return m.teamId !== null && m.teamId === state.hiderTeamId
    ? "hider_team"
    : "seeker_side";
}

export function openPause(state: GameState): PauseRecord | undefined {
  const last = state.pauses.at(-1);
  return last !== undefined && last.resumedAt === null ? last : undefined;
}

export function currentDay(state: GameState): GameDayRecord | undefined {
  return state.days.at(-1);
}

/** `null` outside `in_progress`. Resting wins over paused (§2.3). */
export function clockStateOf(state: GameState): ClockState | null {
  if (state.status !== "in_progress") return null;
  if (state.dayStart !== null) return "resting";
  if (openPause(state) !== undefined) return "paused";
  return "active";
}

/**
 * Game-pause and rest intervals for `ClockTimer` maths. After the game ends the
 * game clock stays stopped.
 */
export function exclusionsOf(state: GameState): Exclusions {
  const game_pause: Interval[] = state.pauses.map((p) => ({
    start: p.pausedAt,
    end: p.resumedAt,
  }));
  const rest_period: Interval[] = state.rests.map((r) => ({
    start: r.startedAt,
    end: r.endedAt,
  }));
  if (state.endedAt !== null) {
    game_pause.push({ start: state.endedAt, end: null });
  }
  return { game_pause, rest_period, move_window: [], overdue_question: [] };
}

// ---------------------------------------------------------------------------
// Events

type GameEv<T extends string, P> = DomainEvent<T, P>;

export interface GameStartedPayload {
  hidingOrder: readonly TeamId[];
  rngSeedCommitment: string;
  /** Day 1's scheduled end, if it is still ahead. */
  plannedEndAt: Temporal.ZonedDateTime | null;
}

export type GameLifecycleEvent =
  | GameEv<"GameStarted", GameStartedPayload>
  | GameEv<"HiderTeamAssigned", { teamId: TeamId }>
  | GameEv<"MemberLeft", { membershipId: MembershipId }>
  | GameEv<"GamePaused", {
    pauseId: Id<"Pause">;
    reason: PauseReason;
    note?: string;
  }>
  | GameEv<"ResumePositionPinned", {
    membershipId: MembershipId;
    fixId: Id<"Fix"> | null;
  }>
  | GameEv<"GameResumeApproved", {
    pauseId: Id<"Pause">;
    membershipId: MembershipId;
    side: Side;
  }>
  | GameEv<"GameResumeForced", {
    pauseId: Id<"Pause">;
    hostId: MembershipId;
    /** Players who had not approved. The confirmation dialog named them. */
    notApproved: readonly MembershipId[];
  }>
  | GameEv<"GameResumed", {
    pauseId: Id<"Pause">;
    via: "approvals" | "forced";
  }>
  | GameEv<"PlayerBackAtPosition", { membershipId: MembershipId }>
  | GameEv<"GameDayEnded", {
    dayIndex: number;
    trigger: "scheduled" | "host";
  }>
  | GameEv<"GameDayStartCheckOpened", { dayIndex: number }>
  | GameEv<"GameDayStartConfirmed", {
    dayIndex: number;
    membershipId: MembershipId;
    teamId: TeamId;
  }>
  | GameEv<"GameDayStarted", {
    dayIndex: number;
    startedBy: "team_confirmations" | "host";
    plannedEndAt: Temporal.ZonedDateTime | null;
  }>
  | GameEv<"HardOutReached", { runPolicy: HardOutRunPolicy }>
  | GameEv<"GameEnded", { reason: "all_runs_complete" | "hard_out" }>
  | GameEv<"GameAbandoned", Record<string, never>>;

const PUBLIC = { visibility: "public", reveals: [] } as const;

/**
 * Visibility of the lifecycle events (01 §9). Everything is public except a
 * player's resume position, which only that player's own stream carries
 * ("Resume positions: own only"). `GamePaused` and `GameDayEnded` stay public
 * because they carry no positions; the positions come as one
 * `ResumePositionPinned` per player right after them.
 */
export const gameLifecycleVisibility = defineVisibility<GameLifecycleEvent>({
  GameStarted: PUBLIC,
  HiderTeamAssigned: PUBLIC,
  MemberLeft: PUBLIC,
  GamePaused: PUBLIC,
  ResumePositionPinned: {
    visibility: "actor_only",
    recipients: (p) => [p.membershipId],
    reveals: [],
  },
  GameResumeApproved: PUBLIC,
  GameResumeForced: PUBLIC,
  GameResumed: PUBLIC,
  PlayerBackAtPosition: PUBLIC,
  GameDayEnded: PUBLIC,
  GameDayStartCheckOpened: PUBLIC,
  GameDayStartConfirmed: PUBLIC,
  GameDayStarted: PUBLIC,
  HardOutReached: PUBLIC,
  // Final standings and the RNG seed reveal are added by scoring tasks.
  GameEnded: PUBLIC,
  GameAbandoned: PUBLIC,
});

export type GameLifecycleEventType = GameLifecycleEvent["type"];

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

export interface PinnedFix {
  membershipId: MembershipId;
  fixId: Id<"Fix"> | null;
}

export type GameIntent =
  | Intent<"StartGame", {
    hidingOrder: readonly TeamId[];
    rngSeedCommitment: string;
  }>
  | Intent<"Pause", {
    reason: PauseReason;
    note?: string;
    /** Last fixes the server pinned for each player. */
    resumeFixes?: readonly PinnedFix[];
  }>
  | Intent<"ApproveResume", Record<string, never>>
  | Intent<"ForceResume", { confirmed: boolean }>
  | Intent<"ConfirmBackAtPosition", Record<string, never>>
  | Intent<"EndGameDay", { resumeFixes?: readonly PinnedFix[] }>
  | Intent<"ConfirmGameDayStart", Record<string, never>>
  | Intent<"HostStartGameDay", { confirmed: boolean }>
  | Intent<"LeaveGame", Record<string, never>>
  | Intent<"AbandonGame", Record<string, never>>
  // System only: the run machine's inputs (RULES-05).
  | Intent<"AssignHiderTeam", { teamId: TeamId }>
  | Intent<"CompleteGame", Record<string, never>>;
