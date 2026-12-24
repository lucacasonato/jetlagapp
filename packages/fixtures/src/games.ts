// Games in every state (04 §6.5 `games`, `runs`). Every state is reached by
// submitting intents to the real play machine on a fake clock, so the events
// and the state are exactly what the server would produce. A rules change
// that makes a script invalid fails here, loudly, instead of leaving a stale
// hand-written state behind.
//
// Pure TypeScript, no Node or Deno APIs: stories import this directly.
// Temporal must exist first (`await loadTemporal()`); nothing here builds a
// Temporal value at import time.
import {
  commitSeed,
  createPlayMachine,
  type GameConfig,
  type GeoFix,
  type GeoPoint,
  type Id,
  initialGameState,
  initialPlayState,
  type MembershipId,
  type PlayEvent,
  type PlayIntent,
  type PlayMachine,
  type PlayState,
  QUESTIONS,
  type RosterMember,
  type RunSettings,
  seedFromHex,
  Simulation,
  type StationId,
  type StationPort,
  type TeamId,
} from "@jetlag/rules";
import { FakeClock, minutes } from "@jetlag/time";
import { fixtureGeoPort } from "./question-geo.ts";
import { makeRoom } from "./rooms.ts";
import type { RoomFixture } from "./model.ts";
import { FixtureRng } from "./seed.ts";
import { fixtureEpoch } from "./time.ts";

// ---------------------------------------------------------------------------
// Stations

/**
 * Hiding stations the fixture games use, as plain points in the area of the
 * fixture time zone. They are not read from the synthetic map (that load is
 * async and needs Node); pass `stations` to `makeGame` to use the map's own.
 */
export const FIXTURE_STATIONS: Readonly<Record<string, GeoPoint>> = {
  "station-central": { lat: 47.3779, lon: 8.5403 },
  "station-lakeside": { lat: 47.3669, lon: 8.5446 },
  "station-hill": { lat: 47.3902, lon: 8.5153 },
};

/** Ids of `FIXTURE_STATIONS`, in a stable order. */
export const FIXTURE_STATION_IDS: readonly StationId[] = Object.keys(
  FIXTURE_STATIONS,
) as StationId[];

const EARTH_RADIUS_METERS = 6_371_000;

function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

/** A `StationPort` over a set of points. */
export function stationPort(
  stations: Readonly<Record<string, GeoPoint>> = FIXTURE_STATIONS,
): StationPort {
  return {
    center: (id) => stations[id] ?? null,
    distanceMeters: haversineMeters,
  };
}

// ---------------------------------------------------------------------------
// Room to game config

/** The roster the game machine sees: memberships with their teams. */
export function rosterOf(room: RoomFixture): GameConfig["roster"] {
  return {
    teams: room.teams.map((t) => t.id as TeamId),
    members: room.memberships.map((m): RosterMember => ({
      id: m.id as MembershipId,
      teamId: m.teamId as TeamId | null,
      role: m.role,
      isHost: m.isHost,
    })),
  };
}

export function gameConfigOf(room: RoomFixture): GameConfig {
  return {
    roster: rosterOf(room),
    timeZone: room.room.timeZone,
    schedule: room.room.schedule,
    hardOutAt: room.room.hardOutAt,
    hardOutRunPolicy: room.room.settings.hardOutRunPolicy,
  };
}

export function runSettingsOf(room: RoomFixture): RunSettings {
  const s = room.room.settings;
  return {
    size: s.size,
    units: s.units,
    rotations: s.rotations,
    planningAutoStart: s.planningAutoStart,
    announceEndGameToSeekers: s.announceEndGameToSeekers,
    // Not a room setting yet.
    randomizeIncludesCustomRadar: false,
    diceMode: s.diceMode,
  };
}

// ---------------------------------------------------------------------------
// Driver

type Actor = MembershipId | "system";
type IntentType = PlayIntent["type"];
type PayloadOf<T extends IntentType> = Extract<PlayIntent, { type: T }>[
  "payload"
];

/**
 * Plays a game forward through the real machine. Scripts (`GameStep`) use it
 * to reach a state. A rejected intent throws, because it means the script no
 * longer fits the rules.
 */
export class GameDriver {
  readonly room: RoomFixture;
  readonly sim: Simulation<PlayState, PlayIntent, PlayEvent>;
  readonly clock: FakeClock;
  readonly stations: Readonly<Record<string, GeoPoint>>;
  readonly gameId: Id<"Game">;
  readonly #rng: FixtureRng;
  #intents = 0;

  constructor(
    room: RoomFixture,
    options: {
      readonly machine: PlayMachine;
      readonly stations: Readonly<Record<string, GeoPoint>>;
      readonly start: Temporal.Instant;
      readonly seed: string;
    },
  ) {
    this.room = room;
    this.stations = options.stations;
    this.#rng = new FixtureRng(`game/${options.seed}`);
    this.clock = new FakeClock(options.start);
    this.gameId = (room.room.gameId ?? `game_${this.#rng.hex(12)}`) as Id<
      "Game"
    >;
    this.sim = new Simulation(
      options.machine,
      initialPlayState(
        initialGameState(gameConfigOf(room)),
        runSettingsOf(room),
      ),
      this.clock,
      this.gameId,
    );
  }

  get state(): PlayState {
    return this.sim.state;
  }

  get now(): Temporal.Instant {
    return this.clock.now();
  }

  /** A fresh id for a fix, a station pick or anything else needing one. */
  hex(length: number): string {
    return this.#rng.hex(length);
  }

  /** The host membership. */
  get host(): MembershipId {
    return this.room.memberships.find((m) => m.isHost)!.id as MembershipId;
  }

  /** Players of one team, in membership order. */
  team(teamId: TeamId): MembershipId[] {
    return this.room.memberships
      .filter((m) => m.role === "player" && m.teamId === teamId)
      .map((m) => m.id as MembershipId);
  }

  /** The current run's hider team. */
  get hiderTeamId(): TeamId {
    return this.state.runs.at(-1)!.hiderTeamId;
  }

  /** Players on the hider team in the current run. */
  hiders(): MembershipId[] {
    return this.team(this.hiderTeamId);
  }

  /** Players on every other team in the current run. */
  seekers(): MembershipId[] {
    return this.room.memberships
      .filter((m) =>
        m.role === "player" && m.teamId !== null &&
        m.teamId !== this.hiderTeamId
      )
      .map((m) => m.id as MembershipId);
  }

  /** Submits an intent and returns the types of the events it produced. */
  submit<T extends IntentType>(
    type: T,
    payload: PayloadOf<T>,
    actor: Actor,
  ): string[] {
    const intent = {
      type,
      payload,
      intentId: `intent-${++this.#intents}`,
    } as PlayIntent;
    const result = this.sim.submit(intent, actor);
    if (!result.ok) {
      throw new Error(`fixture script: ${type} rejected: ${result.error.code}`);
    }
    return result.events.map((e) => e.type);
  }

  advance(duration: Temporal.Duration): void {
    this.sim.advance(duration);
  }

  advanceTo(instant: Temporal.Instant): void {
    this.sim.advanceTo(instant);
  }
}

/** One part of a script. */
export type GameStep = (d: GameDriver) => void;

// ---------------------------------------------------------------------------
// Steps

/** The host starts the game. Hiding order is the room's team order. */
export const startGame: GameStep = (d) => {
  const seed = seedFromHex(d.hex(64));
  d.submit("StartGame", {
    hidingOrder: d.room.teams.map((t) => t.id as TeamId),
    rngSeedCommitment: commitSeed(seed),
    startLocation: { lat: 47.3769, lon: 8.5417 },
  }, d.host);
};

/** The hider team starts the hiding period early. */
export const startHiding: GameStep = (d) => {
  d.submit("StartHidingPeriod", {}, d.hiders()[0]!);
};

/** The hider team declares `stationId` (default: the first station). */
export function declareStation(stationId?: StationId): GameStep {
  return (d) => {
    const id = stationId ?? FIXTURE_STATION_IDS[0]!;
    d.submit("DeclareStation", {
      stationId: id,
      anchorFix: d.stations[id] ?? null,
    }, d.hiders()[0]!);
  };
}

/** Lets the hiding period run out. Seeking starts. */
export const endHidingPeriod: GameStep = (d) => {
  const run = d.state.runs.at(-1)!;
  d.advanceTo(run.hidingPeriodStartedAt!.add(run.hidingPeriod!));
};

/** Seekers roam for `duration` of game clock. */
export function roam(duration: Temporal.Duration): GameStep {
  return (d) => d.advance(duration);
}

/** A seeker is in the zone and off transit: the end game begins. */
export const detectEndGame: GameStep = (d) => {
  d.submit("DetectEndGame", {
    seekerId: d.seekers()[0]!,
    offTransitFor: minutes(1),
    hidingSpot: d.stations["station-central"] ?? null,
  }, "system");
};

/** The hider declares the end game. */
export const declareEndGame: GameStep = (d) => {
  d.submit("DeclareEndGame", {
    hidingSpot: d.stations["station-central"] ?? null,
  }, d.hiders()[0]!);
};

/** A seeker claims the hider is found. The hider side has not answered. */
export const claimFound: GameStep = (d) => {
  d.submit("ClaimFound", {}, d.seekers()[0]!);
};

export const confirmFound: GameStep = (d) => {
  d.submit("ConfirmFound", {}, d.hiders()[0]!);
};

export const disputeFound: GameStep = (d) => {
  d.submit("DisputeFound", {}, d.hiders()[0]!);
};

/** Settlement is done: the run is scored and the next planning starts. */
export const scoreRun: GameStep = (d) => {
  d.submit("ScoreRun", {}, "system");
};

/** The last run's setup: hide, lock the station, reach seeking. */
export const hideAndSeek: GameStep = (d) => {
  startHiding(d);
  declareStation()(d);
  endHidingPeriod(d);
};

/** One full run in a few minutes: hide, seek, found, scored. */
export const playRun: GameStep = (d) => {
  hideAndSeek(d);
  roam(minutes(25))(d);
  claimFound(d);
  confirmFound(d);
  scoreRun(d);
};

/** A seeker pauses the game. Every player's resume fix is pinned. */
export function pauseGame(
  reason: "safety" | "comfort" | "technical" | "other" = "comfort",
): GameStep {
  return (d) => {
    d.submit("Pause", {
      reason,
      resumeFixes: d.room.memberships
        .filter((m) => m.role === "player" && m.teamId !== null)
        .map((m) => ({
          membershipId: m.id as MembershipId,
          fixId: `fix_${d.hex(12)}` as Id<"Fix">,
        })),
    }, d.seekers()[0]!);
  };
}

/** The first player of the hider team approves the resume. */
export const approveResumeAsHider: GameStep = (d) => {
  d.submit("ApproveResume", {}, d.hiders()[0]!);
};

/** The host ends the current game day. A rest starts. */
export const endGameDay: GameStep = (d) => {
  d.submit("EndGameDay", {}, d.host);
};

/** Moves to the start of the next scheduled day, so its start check opens. */
export const waitForNextDay: GameStep = (d) => {
  const next = d.state.game.dayStart?.dayIndex;
  const day = d.room.room.schedule.find((s) => s.index === next);
  if (day === undefined) throw new Error("fixture script: no next game day");
  d.advanceTo(day.startsAt.toInstant());
};

/** Lets the current game day run out on the clock. A rest starts. */
export const runOutDay: GameStep = (d) => {
  const end = d.state.game.days.at(-1)?.plannedEndAt;
  if (end === null || end === undefined) {
    throw new Error("fixture script: the day has no planned end");
  }
  d.advanceTo(end.toInstant());
};

/** Ends a day, rests, and starts the next day from the host. */
export const throughRest: GameStep = (d) => {
  runOutDay(d);
  waitForNextDay(d);
  hostStartDay(d);
};

/** The first player of each of `teams` confirms the day start. */
export function confirmDayStart(teams: number): GameStep {
  return (d) => {
    for (const team of d.room.teams.slice(0, teams)) {
      d.submit("ConfirmGameDayStart", {}, d.team(team.id as TeamId)[0]!);
    }
  };
}

/** The host starts the next day without waiting for the teams. */
export const hostStartDay: GameStep = (d) => {
  d.submit("HostStartGameDay", { confirmed: true }, d.host);
};

// ---------------------------------------------------------------------------
// Fixtures

export type GameFixture = {
  /** The key in the registry it came from, or `custom`. */
  readonly name: string;
  readonly room: RoomFixture;
  readonly gameId: Id<"Game">;
  readonly config: GameConfig;
  readonly settings: RunSettings;
  /** The state after the script, from the real `evolve`. */
  readonly state: PlayState;
  /** Every event the script produced, in order. */
  readonly events: readonly PlayEvent[];
  /** The fake clock when the script ended. */
  readonly now: Temporal.Instant;
  readonly stations: Readonly<Record<string, GeoPoint>>;
};

export type MakeGameOptions = {
  readonly name?: string;
  readonly seed?: string;
  readonly room: RoomFixture;
  readonly stations?: Readonly<Record<string, GeoPoint>>;
  /** Replaces the play machine. Later rules tasks pass the composed one. */
  readonly machine?: PlayMachine;
  /** Where the fake clock starts. Default: first game day, or fixture epoch. */
  readonly start?: Temporal.Instant;
  readonly script: readonly GameStep[];
};

/** Runs `script` against a room's game and returns the result. */
export function makeGame(options: MakeGameOptions): GameFixture {
  const stations = options.stations ?? FIXTURE_STATIONS;
  const firstDay = options.room.room.schedule[0];
  const driver = new GameDriver(options.room, {
    machine: options.machine ?? createPlayMachine(stationPort(stations)),
    stations,
    start: options.start ??
      (firstDay === undefined ? fixtureEpoch() : firstDay.startsAt.toInstant()),
    seed: options.seed ?? options.name ?? "game",
  });
  for (const step of options.script) step(driver);
  return {
    name: options.name ?? "custom",
    room: options.room,
    gameId: driver.gameId,
    config: gameConfigOf(options.room),
    settings: runSettingsOf(options.room),
    state: driver.state,
    events: driver.sim.events,
    now: driver.now,
    stations,
  };
}

// ---------------------------------------------------------------------------
// The state registry

/** A named game state: which room, and the script that reaches it. */
export type GameStateSpec = {
  /** One line for the gallery. Not shown to players. */
  readonly description: string;
  readonly room: () => RoomFixture;
  readonly script: readonly GameStep[];
  /** The play machine to run the script on. Default: the run machine alone. */
  readonly machine?: () => PlayMachine;
};

const rooms = {
  /** Three teams (2, 2, 1), one spectator, no schedule. Size M. */
  open: () =>
    makeRoom({
      seed: "game-open",
      size: "M",
      teamSizes: [2, 2, 1],
      spectators: 1,
      status: "started",
    }),
  /** Two teams over three game days with a hard-out. Size S. */
  days: (
    policy: "score_as_found" | "void_run" = "score_as_found",
    hardOutInLastDay = false,
  ): RoomFixture => {
    const made = makeRoom({
      seed: policy === "void_run" ? "game-days-void" : "game-days",
      size: "S",
      teamSizes: [2, 2],
      days: [[9, 19], [9, 19], [9, 17]],
      hardOut: true,
      status: "started",
      settings: { hardOutRunPolicy: policy },
    });
    const last = made.room.schedule.at(-1)!;
    // The default hard-out is after the last day. This one cuts it short.
    return hardOutInLastDay
      ? {
        ...made,
        room: { ...made.room, hardOutAt: last.endsAt.subtract({ hours: 2 }) },
      }
      : made;
  },
};

/** Through days 1 and 2 into day 3, then to the hard-out. */
const toHardOut: GameStep = (d) => {
  throughRest(d);
  throughRest(d);
  d.advanceTo(d.room.room.hardOutAt!.toInstant());
};

const seekingScript = [startGame, hideAndSeek, roam(minutes(20))] as const;

/**
 * Every game and run state the game and run machines can reach. Question and
 * curse states are `QUESTION_STATES` and `CURSE_STATES`.
 */
export const GAME_STATES = {
  lobby: {
    description: "Room in the lobby: no game events yet.",
    room: () =>
      makeRoom({
        seed: "game-lobby",
        size: "M",
        teamSizes: [2, 2, 1],
        spectators: 1,
        status: "lobby",
      }),
    script: [],
  },
  started: {
    description: "Game just started: run 1 is planning.",
    room: rooms.open,
    script: [startGame],
  },
  hidingPeriod: {
    description: "Hiding period running, station declared.",
    room: rooms.open,
    script: [startGame, startHiding, declareStation(), roam(minutes(10))],
  },
  hidingPeriodNoStation: {
    description: "Hiding period running, no station yet.",
    room: rooms.open,
    script: [startGame, startHiding, roam(minutes(10))],
  },
  seeking: {
    description: "Seeking: station locked, zone set, seekers roaming.",
    room: rooms.open,
    script: seekingScript,
  },
  seekingNoStation: {
    description: "Seeking started but the hider never declared a station.",
    room: rooms.open,
    script: [startGame, startHiding, endHidingPeriod, roam(minutes(2))],
  },
  endGameComputed: {
    description: "End game, detected from a seeker's position.",
    room: rooms.open,
    script: [...seekingScript, detectEndGame, roam(minutes(2))],
  },
  endGameDeclared: {
    description: "End game, declared by the hider.",
    room: rooms.open,
    script: [...seekingScript, declareEndGame, roam(minutes(2))],
  },
  foundPending: {
    description: "A seeker claimed the hider is found; waiting for the hider.",
    room: rooms.open,
    script: [...seekingScript, detectEndGame, claimFound, roam(minutes(1))],
  },
  foundDisputed: {
    description: "A found claim was disputed; seeking goes on.",
    room: rooms.open,
    script: [...seekingScript, claimFound, disputeFound, roam(minutes(1))],
  },
  settlement: {
    description: "Found and confirmed; the run waits to be scored.",
    room: rooms.open,
    script: [...seekingScript, claimFound, confirmFound],
  },
  betweenRuns: {
    description: "Run 1 scored; run 2 is planning for the next hider team.",
    room: rooms.open,
    script: [startGame, playRun, roam(minutes(3))],
  },
  lastRunSeeking: {
    description: "Third and last run, seeking.",
    room: rooms.open,
    script: [startGame, playRun, playRun, hideAndSeek, roam(minutes(20))],
  },
  gameEnded: {
    description: "All runs done: the game is completed.",
    room: rooms.open,
    script: [startGame, playRun, playRun, playRun],
  },
  abandoned: {
    description: "The host abandoned the game during seeking.",
    room: rooms.open,
    script: [
      ...seekingScript,
      (d) => d.submit("AbandonGame", {}, d.host),
    ],
  },
  paused: {
    description: "Paused during seeking; nobody approved the resume yet.",
    room: rooms.open,
    script: [...seekingScript, pauseGame("safety"), roam(minutes(4))],
  },
  pausedPartlyApproved: {
    description: "Paused; the hider side approved, the pauser has not.",
    room: rooms.open,
    script: [
      ...seekingScript,
      pauseGame("comfort"),
      roam(minutes(2)),
      approveResumeAsHider,
    ],
  },
  resumed: {
    description: "Paused and resumed by the host: a closed pause on record.",
    room: rooms.open,
    script: [
      ...seekingScript,
      pauseGame("technical"),
      roam(minutes(3)),
      (d) => d.submit("ForceResume", { confirmed: true }, d.host),
      roam(minutes(2)),
    ],
  },
  resting: {
    description: "Game day 1 ended; resting until day 2.",
    room: () => rooms.days(),
    script: [
      ...seekingScript,
      endGameDay,
      roam(minutes(30)),
    ],
  },
  restingCheckOpen: {
    description: "Day 2 start check is open; one team confirmed.",
    room: () => rooms.days(),
    script: [
      ...seekingScript,
      endGameDay,
      waitForNextDay,
      confirmDayStart(1),
    ],
  },
  dayTwo: {
    description: "Day 2 running: the run continues after a rest.",
    room: () => rooms.days(),
    script: [
      ...seekingScript,
      endGameDay,
      waitForNextDay,
      hostStartDay,
      roam(minutes(15)),
    ],
  },
  hardOut: {
    description: "Hard-out reached during seeking; the run is scored as found.",
    room: () => rooms.days("score_as_found", true),
    script: [...seekingScript, toHardOut],
  },
  hardOutVoid: {
    description: "Hard-out reached during seeking; the run is void.",
    room: () => rooms.days("void_run", true),
    script: [...seekingScript, toHardOut],
  },
} as const satisfies Record<string, GameStateSpec>;

export type GameStateName = keyof typeof GAME_STATES;

// Question states (RULES-06). The scripts ask and answer through the real
// question machine, with a small geo port over straight-line distances.
const questionMachine = (): PlayMachine =>
  createPlayMachine(stationPort(FIXTURE_STATIONS), {
    questions: { geo: fixtureGeoPort() },
  });

/** A fix `northMetres` north of the hider's station, taken now. */
function fixAt(d: GameDriver, northMetres: number, accuracyM = 10): GeoFix {
  const run = d.state.runs.at(-1)!;
  const station = d.stations[run.station!]!;
  return {
    lat: station.lat + northMetres / 111_000,
    lon: station.lon,
    accuracyM,
    fixAt: d.now,
  };
}

/** The radar question of the room's size with the smallest printed distance. */
export function firstRadarId(size: "S" | "M" | "L"): string {
  return QUESTIONS.find((q) =>
    q.category === "radar" && q.id !== "radar.choose" && q.sizes.includes(size)
  )!.id;
}

/** The seekers ask a radar question from 440 m away. `hiderFix: false` leaves the hider with no fix. */
export function askRadar(options: { hiderFix?: boolean } = {}): GameStep {
  return (d) => {
    d.submit("AskQuestion", {
      catalogId: firstRadarId(d.state.settings.size),
      askFix: fixAt(d, 440),
      manualPin: false,
      hiderFix: options.hiderFix === false ? null : fixAt(d, 0),
    }, d.seekers()[0]!);
  };
}

/** The hider sends the computed answer from a fresh fix. */
export const sendComputedAnswer: GameStep = (d) => {
  const question = d.state.runs.at(-1)!.questions.at(-1)!;
  d.submit("SendAnswer", {
    questionId: question.id,
    how: "computed",
    answerFix: fixAt(d, 0),
  }, d.hiders()[0]!);
};

/** The hider asserts an answer because no usable location exists. */
export const sendAssertedAnswer: GameStep = (d) => {
  const question = d.state.runs.at(-1)!.questions.at(-1)!;
  d.submit("SendAnswer", {
    questionId: question.id,
    how: "asserted",
    answer: { kind: "no" },
    serverAnchorFix: null,
  }, d.hiders()[0]!);
};

export const QUESTION_STATES = {
  questionPending: {
    description: "A radar question is waiting for the hider's answer.",
    room: rooms.open,
    script: [...seekingScript, askRadar()],
    machine: questionMachine,
  },
  questionAnswered: {
    description: "The hider answered the radar question from a fresh fix.",
    room: rooms.open,
    script: [
      ...seekingScript,
      askRadar(),
      roam(minutes(1)),
      sendComputedAnswer,
    ],
    machine: questionMachine,
  },
  questionAsserted: {
    description: "The hider had no location and asserted the answer.",
    room: rooms.open,
    script: [
      ...seekingScript,
      askRadar({ hiderFix: false }),
      roam(minutes(1)),
      sendAssertedAnswer,
    ],
    machine: questionMachine,
  },
  questionOverdue: {
    description: "The answer deadline passed with the question unanswered.",
    room: rooms.open,
    script: [...seekingScript, askRadar(), roam(minutes(8))],
    machine: questionMachine,
  },
} as const satisfies Record<string, GameStateSpec>;

// TODO(RULES-09): curse states (cast, active with counters and timers,
// cleared, ...), built the same way on the curse machine.
export const CURSE_STATES = {} as const satisfies Record<
  string,
  GameStateSpec
>;

/** Every registered game state. */
export const ALL_GAME_STATES = {
  ...GAME_STATES,
  ...QUESTION_STATES,
  ...CURSE_STATES,
} as const satisfies Record<string, GameStateSpec>;

export type AnyGameStateName = keyof typeof ALL_GAME_STATES;

/** Builds one registered state. The result is the same on every call. */
export function gameState(name: AnyGameStateName): GameFixture {
  const spec: GameStateSpec = ALL_GAME_STATES[name];
  return makeGame({
    name,
    room: spec.room(),
    script: spec.script,
    ...(spec.machine === undefined ? {} : { machine: spec.machine() }),
  });
}

/** Every registered state, built. Used by tests and the gallery index. */
export function allGameStates(): GameFixture[] {
  return (Object.keys(ALL_GAME_STATES) as AnyGameStateName[]).map(gameState);
}
