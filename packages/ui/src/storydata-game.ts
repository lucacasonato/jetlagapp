// Shared data for the DS-06 stories, from the fixtures. Call these from a
// story's render, not at module load, because the fixtures use Temporal.

import {
  avatarSvg,
  fixtureEpoch,
  gameState,
  makeRoom,
  roomVariant,
  type RoomVariantName,
  type TeamColorSlot,
} from "@jetlag/fixtures";
import type { BoardTeam } from "./lobby/board.ts";
import {
  type PlayerView,
  sizeName,
  type TeamSlot,
  type TeamView,
} from "./game/game.ts";
import {
  type HidingRunView,
  type RoomSettingsView,
  runStatus,
} from "./lobby/room.ts";
import { type UserText, userText } from "./msg.ts";

const SLOT: Readonly<Record<TeamColorSlot, TeamSlot>> = {
  "team.1": "team.1",
  "team.2": "team.2",
  "team.3": "team.3",
  "team.4": "team.4",
  "team.5": "team.5",
  "team.6": "team.6",
};

/** The lobby of a medium game: three teams and two people with no team. */
export function storyBoard(
  options: {
    readonly teamSizes?: readonly number[];
    readonly unassigned?: number;
  } = {},
): { teams: BoardTeam[]; unassigned: PlayerView[] } {
  const fixture = makeRoom({
    seed: "ds06-board",
    size: "M",
    teamSizes: options.teamSizes ?? [3, 2, 4],
    unassigned: options.unassigned ?? 2,
    status: "lobby",
  });
  const person = (userId: string): PlayerView => {
    const user = fixture.users.find((u) => u.id === userId)!;
    return {
      id: user.id,
      name: userText(user.displayName),
      src: `data:image/svg+xml,${encodeURIComponent(avatarSvg(user.avatar))}`,
    };
  };
  const players = fixture.memberships.filter((m) => m.role === "player");
  return {
    teams: fixture.teams.map((team) => ({
      team: {
        id: team.id,
        name: userText(team.name),
        slot: SLOT[team.color],
      },
      players: players.filter((m) => m.teamId === team.id).map((m) =>
        person(m.userId)
      ),
    })),
    unassigned: players.filter((m) => m.teamId === null).map((m) =>
      person(m.userId)
    ),
  };
}

/** The first few players of the lobby, as list rows need them. */
export function storyPlayers(count: number): PlayerView[] {
  const { teams, unassigned } = storyBoard();
  return [...teams.flatMap((t) => t.players), ...unassigned].slice(0, count);
}

/** The time anchors of the time stories: the fixture epoch and offsets from it. */
export function storyClockStart(): Temporal.Instant {
  return fixtureEpoch();
}

/** The hiding period of the fixture game: when it started, when it ends, and now. */
export function storyHidingPeriod(): {
  readonly startedAt: Temporal.Instant;
  readonly deadline: Temporal.Instant;
  readonly now: Temporal.Instant;
} {
  const game = gameState("hidingPeriod");
  const run = game.state.runs.at(-1)!;
  const startedAt = run.hidingPeriodStartedAt!;
  return {
    startedAt,
    deadline: startedAt.add(run.hidingPeriod!),
    now: game.now,
  };
}

/** An invite to the fixture lobby. The link is made up and goes nowhere. */
export function storyInvite(): {
  readonly url: string;
  readonly code: string;
  readonly roomName: UserText;
  readonly expiresAt: Temporal.Instant;
} {
  const fixture = makeRoom({ seed: "ds06-invite", status: "lobby" });
  return {
    url: `https://jetlag.example/join/${fixture.room.id}`,
    code: "K7QM-4TXD",
    roomName: userText(fixture.room.name),
    expiresAt: fixtureEpoch().add({ hours: 24 }),
  };
}

/** The address a sign-in story verifies: an example address. */
export function storyEmail(): UserText {
  return userText(["mira", "example.test"].join("@"));
}

/**
 * The settings of a fixture room as the summary shows them. The map name is
 * user text made up for the story: the fixtures only carry a map id.
 */
export function storyRoomSettings(
  variant: RoomVariantName = "multiDay",
  options: { readonly latestVersion?: number } = {},
): RoomSettingsView {
  const { room } = roomVariant(variant);
  return {
    size: sizeName(room.settings.size),
    units: room.settings.units,
    timeZone: room.timeZone,
    map: {
      name: userText("Zurich"),
      version: room.map.version,
      latestVersion: options.latestVersion,
    },
    rotations: room.settings.rotations,
    expansion: room.settings.expansion1Enabled,
    schedule: room.schedule.map((day) => ({
      index: day.index,
      startsAt: day.startsAt,
      endsAt: day.endsAt,
    })),
    hardOutAt: room.hardOutAt,
  };
}

/** The teams of the fixture lobby, as the run order needs them. */
export function storyTeams(): TeamView[] {
  return storyBoard().teams.map((entry) => entry.team);
}

/**
 * One run per team, in order. `current` is the index of the run being played,
 * or -1 before the game starts. Finished runs carry a made-up hiding time.
 */
export function storyRuns(current: number, count = 3): HidingRunView[] {
  const teams = storyTeams();
  return Array.from({ length: count }, (_, index) => ({
    team: teams[index % teams.length]!,
    status: runStatus(index, current),
    score: index < current
      ? Temporal.Duration.from({ minutes: 48 + index * 11, seconds: 20 })
      : undefined,
  }));
}
