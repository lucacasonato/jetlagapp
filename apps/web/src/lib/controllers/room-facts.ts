// The game's frozen room facts, from the room view (05 §2.3). The fold starts
// from the state of a game without events, which the server builds from the
// same facts when the host starts the game (`gameConfigFrom`). Members who
// left before the start are not in the view, so the roster matches.
import type { Api } from "@jetlag/client";
import {
  defaultRunSettings,
  type GameConfig,
  gameMachine,
  type GameState,
  initialGameState,
  initialPlayState,
  type MembershipId,
  type PlayState,
  type TeamId,
} from "@jetlag/rules";

export type RoomWire = Awaited<ReturnType<Api["rooms"]["get"]>>;

/** What the shell keeps of a room: enough to rebuild the state offline. */
export interface RoomFacts {
  readonly settings: {
    readonly size: RoomWire["settings"]["size"];
    readonly units: RoomWire["settings"]["units"];
    readonly expansion: boolean;
    readonly timeZone: RoomWire["settings"]["timeZone"];
    readonly rotations: number;
    readonly announceEndGameToSeekers: boolean;
    readonly inAppDice: boolean;
    readonly schedule: {
      readonly days: readonly { startsAt: string; endsAt: string }[];
      readonly hardOutAt: string | null;
      readonly hardOutRunPolicy: "score_as_found" | "void_run";
    };
  };
  readonly mapVersionId: string;
  /** The viewer's own membership: the pseudonym in the streams. */
  readonly viewer: string;
  readonly teams: readonly { id: string; name: string; color: string }[];
  readonly members: readonly {
    membershipId: string;
    displayName: string;
    teamId: string | null;
    isHost: boolean;
  }[];
  readonly hidingOrder: readonly string[];
  /**
   * When the game started. A viewer's streams may not carry `GameStarted`, and
   * the days and rests that follow need day 1 to be there. Facts cached before
   * this field have none.
   */
  readonly startedAt?: string | undefined;
}

/** The part of a room view the shell needs. `undefined` for a room with no game. */
export function factsOf(room: RoomWire): RoomFacts | undefined {
  if (room.game === null) return undefined;
  const { settings } = room;
  return {
    settings: {
      size: settings.size,
      units: settings.units,
      expansion: settings.expansion ?? false,
      timeZone: settings.timeZone,
      rotations: settings.rotations ?? 1,
      announceEndGameToSeekers: settings.announceEndGameToSeekers ?? false,
      inAppDice: settings.inAppDice ?? true,
      schedule: {
        days: (settings.schedule?.days ?? []).map((day) => ({
          startsAt: String(day.startsAt),
          endsAt: String(day.endsAt),
        })),
        hardOutAt: settings.schedule?.hardOutAt == null
          ? null
          : String(settings.schedule.hardOutAt),
        hardOutRunPolicy: settings.schedule?.hardOutRunPolicy ??
          "score_as_found",
      },
    },
    mapVersionId: settings.mapVersionId,
    viewer: room.viewer.membershipId,
    teams: room.teams.map((t) => ({ id: t.id, name: t.name, color: t.color })),
    members: room.members.map((m) => ({
      membershipId: m.membershipId,
      displayName: m.displayName,
      teamId: m.teamId,
      isHost: m.role === "owner",
    })),
    hidingOrder: room.game.hidingOrder,
    startedAt: String(room.game.startedAt),
  };
}

const zoned = (value: string) => Temporal.ZonedDateTime.from(value);

/** The state before the first event. */
export function initialPlayStateOf(facts: RoomFacts): PlayState {
  const { settings } = facts;
  const playing = facts.teams.filter((t) =>
    facts.members.some((m) => m.teamId === t.id)
  ).map((t) => t.id as TeamId);
  const config: GameConfig = {
    roster: {
      teams: playing,
      members: facts.members.map((m) => ({
        id: m.membershipId as MembershipId,
        teamId: m.teamId as TeamId | null,
        role: "player" as const,
        isHost: m.isHost,
      })),
    },
    timeZone: settings.timeZone,
    schedule: settings.schedule.days.map((day, i) => ({
      index: i + 1,
      startsAt: zoned(day.startsAt),
      endsAt: zoned(day.endsAt),
    })),
    hardOutAt: settings.schedule.hardOutAt === null
      ? null
      : zoned(settings.schedule.hardOutAt),
    hardOutRunPolicy: settings.schedule.hardOutRunPolicy,
  };
  return initialPlayState(
    startedGame(initialGameState(config), facts),
    defaultRunSettings(settings.size, settings.units, {
      rotations: settings.rotations,
      announceEndGameToSeekers: settings.announceEndGameToSeekers,
      diceMode: settings.inAppDice ? "either" : "physical",
    }),
  );
}

/**
 * The game as `GameStarted` leaves it, for a game the room says has started.
 * The first day is there for the pauses, rests and days that follow it.
 */
function startedGame(game: GameState, facts: RoomFacts): GameState {
  if (facts.startedAt === undefined) return game;
  const at = Temporal.Instant.from(facts.startedAt);
  const first = game.config.schedule[0];
  return gameMachine.evolve(game, {
    type: "GameStarted",
    at,
    actor: "system",
    payload: {
      hidingOrder: facts.hidingOrder as readonly TeamId[],
      rngSeedCommitment: "",
      plannedEndAt: first !== undefined &&
          Temporal.Instant.compare(first.endsAt.toInstant(), at) > 0
        ? first.endsAt
        : null,
    },
  } as never);
}

/** A team's name, for "Team Blue is hiding". */
export function teamName(
  facts: RoomFacts | undefined,
  teamId: string | undefined,
): string {
  return facts?.teams.find((t) => t.id === teamId)?.name ?? "";
}
