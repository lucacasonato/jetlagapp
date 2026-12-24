// Views of a room for the room components (04 §5.4). They follow `Room` and
// `RoomSettings` of the game model (01 §1.2): a controller maps the server's
// room (SRV-06) to these, the components never see the API types (V2-17).

import type { PlayerView, SizeName, TeamView } from "../game/game.ts";
import type { UserText } from "../msg.ts";
import type { PauseReason } from "../time/countdown.ts";
import type { RunBonuses, RunClockState } from "../time/runclock.ts";

export type UnitsName = "metric" | "imperial";

/** The map a room is pinned to. */
export interface PinnedMapView {
  readonly name: UserText;
  /** The pinned, immutable version. */
  readonly version: number;
  /** A newer published version, when there is one. It never changes the pin. */
  readonly latestVersion?: number | undefined;
}

export interface GameDayView {
  /** 1 for "Day 1". */
  readonly index: number;
  readonly startsAt: Temporal.ZonedDateTime;
  readonly endsAt: Temporal.ZonedDateTime;
}

export interface RoomSettingsView {
  readonly size: SizeName;
  readonly units: UnitsName;
  /** The room's IANA time zone. */
  readonly timeZone: string;
  readonly map: PinnedMapView;
  readonly rotations: number;
  /** Shown when set. */
  readonly expansion?: boolean | undefined;
  /** Empty: one session, no game days. */
  readonly schedule: readonly GameDayView[];
  readonly hardOutAt?: Temporal.ZonedDateTime | null | undefined;
}

export type RoomCardVariant = "live" | "upcoming" | "past";
export type RoomCardRole = "hider" | "seeker" | "spectator";

export interface RoomCardView {
  readonly name: UserText;
  readonly size: SizeName;
  readonly playerCount: number;
  /** A few players for the avatar stack. */
  readonly players?: readonly PlayerView[] | undefined;
  /** Upcoming: the first game day's start. */
  readonly startsAt?: Temporal.ZonedDateTime | undefined;
  /** Past: when the game ended. */
  readonly endedAt?: Temporal.ZonedDateTime | undefined;
}

/** The run clock of a live card: the inputs of `RunClock`. */
export interface RoomCardRunClock {
  readonly state: RunClockState;
  readonly elapsed: Temporal.Duration;
  readonly runningSince?: Temporal.Instant | undefined;
  readonly pauseReason?: PauseReason | undefined;
  /** Only a hider sees these; the card passes the role on to the clock. */
  readonly bonuses?: RunBonuses | undefined;
}

export interface RoomCardBadges {
  /** A question is waiting for an answer. */
  readonly pendingQuestion?: boolean | undefined;
  /** Curses in play that the viewer may see. */
  readonly curses?: number | undefined;
}

export interface RoomCardWinner {
  readonly team: UserText;
  /** The winning run's hiding time. */
  readonly time: Temporal.Duration;
}

export const ROLE_KEYS: Readonly<Record<RoomCardRole, string>> = {
  hider: "lobby.roomCard.role.hider",
  seeker: "lobby.roomCard.role.seeker",
  spectator: "lobby.roomCard.role.spectator",
};

export type RunStatus = "done" | "current" | "next" | "upcoming";

export interface HidingRunView {
  readonly team: TeamView;
  readonly status: RunStatus;
  /** The run's hiding time, for runs that are done. */
  readonly score?: Temporal.Duration | undefined;
}

/**
 * The status of run `index` when run `current` is the one being played.
 * Before the game starts `current` is -1, so the first run is next.
 */
export function runStatus(index: number, current: number): RunStatus {
  if (index < current) return "done";
  if (index === current) return "current";
  return index === current + 1 ? "next" : "upcoming";
}
