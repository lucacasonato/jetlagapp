// Rooms, teams and memberships: lobby variants and a few later states.
// Game state (runs, questions, curses) is TEST-01b.
import {
  composeDeck,
  type DeckConfig,
  type Id,
  type ScheduledGameDay,
  type Size,
  type UnitSystem,
} from "@jetlag/rules";
import { hours } from "@jetlag/time";
import {
  type FixtureMembership,
  type FixtureRoom,
  type FixtureTeam,
  type FixtureUser,
  type RoomFixture,
  type RoomSettings,
  TEAM_COLOR_SLOTS,
} from "./model.ts";
import {
  EDGE_CASE_NAMES,
  fixtureId,
  makeUser,
  NAME_SCRIPTS,
} from "./people.ts";
import { FixtureRng } from "./seed.ts";
import { FIXTURE_TIME_ZONE, fixtureEpoch } from "./time.ts";

const TEAM_NAMES = [
  "Foxes",
  "Nachteulen",
  "فريق الصقور",
  "赤い電車",
  "Тигры",
  "The Very Long Named Team of Determined Seekers",
];

export function defaultRoomSettings(
  overrides: Partial<RoomSettings> = {},
): RoomSettings {
  return {
    size: "S",
    units: "metric",
    rotations: 1,
    mode: "transit",
    seekerMode: "single_side",
    expansion1Enabled: false,
    curseLock: "strict",
    announceEndGameToSeekers: false,
    diceMode: "either",
    randomizeIncludesCustomRadar: false,
    hardOutRunPolicy: "score_as_found",
    revealHiderPathAfterRun: true,
    showHiderHandCountToSeekers: false,
    planningAutoStart: true,
    ...overrides,
  };
}

export type MakeRoomOptions = {
  readonly seed: string;
  readonly name?: string;
  readonly size?: Size;
  readonly units?: UnitSystem;
  /** Players per team, in team order. Empty means no teams. */
  readonly teamSizes?: readonly number[];
  /** Players who joined but have no team yet. */
  readonly unassigned?: number;
  readonly spectators?: number;
  readonly status?: FixtureRoom["status"];
  /** Game days, as `[startHour, endHour]` local hours, one pair per day. */
  readonly days?: readonly (readonly [number, number])[];
  readonly hardOut?: boolean;
  readonly expansion1?: boolean;
  /** Use long, RTL and emoji names for the people. */
  readonly edgeCaseNames?: boolean;
  /** Nobody has unlocked the base deck. */
  readonly noBaseUnlock?: boolean;
  readonly settings?: Partial<RoomSettings>;
};

function schedule(
  days: readonly (readonly [number, number])[],
): ScheduledGameDay[] {
  // The first game day is the day after the fixture epoch.
  const first = Temporal.ZonedDateTime.from(
    `2026-06-14T00:00:00[${FIXTURE_TIME_ZONE}]`,
  );
  return days.map(([from, to], i) => ({
    index: i + 1,
    startsAt: first.add({ days: i }).add({ hours: from }),
    endsAt: first.add({ days: i }).add({ hours: to }),
  }));
}

/** Builds one room with its teams, members and users from a seed. */
export function makeRoom(options: MakeRoomOptions): RoomFixture {
  const rng = new FixtureRng(`room/${options.seed}`);
  const size = options.size ?? "S";
  const units = options.units ?? "metric";
  const teamSizes = options.teamSizes ?? [];
  const status = options.status ?? "lobby";
  const joinedAt = fixtureEpoch().subtract(hours(2));
  const unlocks = {
    base: options.noBaseUnlock !== true,
    expansion1: options.expansion1 === true,
  };

  const total = Math.max(
    1,
    teamSizes.reduce((a, b) => a + b, 0) + (options.unassigned ?? 0) +
      (options.spectators ?? 0),
  );
  // The host (user 0) holds the expansion unlock when the room needs one.
  const users: FixtureUser[] = Array.from({ length: total }, (_, i) => {
    const userUnlocks = {
      base: unlocks.base,
      expansion1: unlocks.expansion1 && i === 0,
    };
    const userRng = rng.fork(`user/${i}`);
    if (options.edgeCaseNames === true) {
      const edge = EDGE_CASE_NAMES[i % EDGE_CASE_NAMES.length]!;
      return makeUser(userRng, {
        script: edge.script,
        name: edge.name,
        unlocks: userUnlocks,
      });
    }
    return makeUser(userRng, {
      script: NAME_SCRIPTS[i % NAME_SCRIPTS.length]!,
      unlocks: userUnlocks,
    });
  });

  const roomId = fixtureId<"Room">("room", rng);
  const teams: FixtureTeam[] = teamSizes.map((_, i) => ({
    id: fixtureId<"Team">("team", rng),
    roomId,
    name: TEAM_NAMES[i % TEAM_NAMES.length]!,
    color: TEAM_COLOR_SLOTS[i % TEAM_COLOR_SLOTS.length]!,
  }));

  // The host is the first user. They play in the first team if there is one,
  // otherwise they are unassigned.
  const memberships: FixtureMembership[] = [];
  let next = 0;
  const add = (
    role: "player" | "spectator",
    teamId: Id<"Team"> | null,
    anchor: boolean,
  ): void => {
    const user = users[next]!;
    memberships.push({
      id: fixtureId<"Membership">("mem", rng),
      roomId,
      userId: user.id,
      role,
      teamId,
      isHost: next === 0,
      isLocationAnchor: anchor,
      joinedAt: joinedAt.add({ minutes: next * 3 }),
      leftAt: null,
      ...(role === "spectator"
        ? { spectatorScope: "seeker_view" as const }
        : {}),
    });
    next++;
  };
  teamSizes.forEach((n, t) => {
    for (let i = 0; i < n; i++) add("player", teams[t]!.id, i === 0);
  });
  for (let i = 0; i < (options.unassigned ?? 0); i++) {
    add("player", null, false);
  }
  for (let i = 0; i < (options.spectators ?? 0); i++) {
    add("spectator", null, false);
  }
  // An empty lobby still has its host.
  if (memberships.length === 0) add("player", null, false);

  const gameDays = schedule(options.days ?? []);
  const settings = defaultRoomSettings({
    size,
    units,
    expansion1Enabled: options.expansion1 === true,
    ...options.settings,
  });
  const deck: DeckConfig = composeDeck(
    settings.expansion1Enabled ? ["base", "expansion1"] : ["base"],
  ).config;
  const lastDay = gameDays.at(-1);

  const room: FixtureRoom = {
    id: roomId,
    name: options.name ?? `room ${options.seed}`,
    createdBy: users[0]!.id,
    map: { mapId: fixtureId<"PlayerMap">("map", rng), version: 1 },
    timeZone: FIXTURE_TIME_ZONE,
    settings,
    deck,
    schedule: gameDays,
    hardOutAt: options.hardOut === true && lastDay !== undefined
      ? lastDay.endsAt.add({ hours: 2 })
      : null,
    status,
    inviteTokenHash: rng.hex(64),
    gameId: status === "lobby" ? null : fixtureId<"Game">("game", rng),
  };
  return { room, teams, memberships, users };
}

/** Lobby and room variants for the gallery and tests. Built on first use. */
export const ROOM_VARIANTS = {
  /** Only the host has joined. */
  emptyLobby: () => makeRoom({ seed: "empty", name: "Empty" }),
  /** Two teams filling up, some unassigned, one spectator. */
  lobbyForming: () =>
    makeRoom({
      seed: "forming",
      size: "M",
      units: "imperial",
      teamSizes: [2, 1],
      unassigned: 2,
      spectators: 1,
    }),
  /** Three full teams: ready to start. Expansion enabled. */
  lobbyReady: () =>
    makeRoom({
      seed: "ready",
      size: "L",
      teamSizes: [2, 2, 2],
      expansion1: true,
    }),
  /** Six teams of one. */
  lobbySoloTeams: () =>
    makeRoom({ seed: "solo", teamSizes: [1, 1, 1, 1, 1, 1] }),
  /** Long, RTL and emoji names everywhere. */
  lobbyEdgeNames: () =>
    makeRoom({
      seed: "edge",
      teamSizes: [3, 3],
      unassigned: 2,
      edgeCaseNames: true,
    }),
  /** Nobody has unlocked the base deck, so the game cannot start. */
  lobbyBlocked: () =>
    makeRoom({ seed: "blocked", teamSizes: [1, 1], noBaseUnlock: true }),
  /** Three game days with rests between them, and a hard-out. */
  multiDay: () =>
    makeRoom({
      seed: "multiday",
      size: "L",
      teamSizes: [2, 2],
      days: [[9, 19], [9, 19], [9, 17]],
      hardOut: true,
    }),
  /** A room whose game has started. */
  started: () =>
    makeRoom({
      seed: "started",
      size: "M",
      teamSizes: [2, 2],
      status: "started",
    }),
  /** A finished room. */
  archived: () =>
    makeRoom({
      seed: "archived",
      teamSizes: [1, 1],
      status: "archived",
    }),
} as const satisfies Record<string, () => RoomFixture>;

export type RoomVariantName = keyof typeof ROOM_VARIANTS;

export function roomVariant(name: RoomVariantName): RoomFixture {
  return ROOM_VARIANTS[name]();
}
