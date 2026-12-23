// Shared setup for the questions engine scenario tests: a game on the
// FakeClock with a fake GeoPort, seekers B and C, hider team A.
import { FakeClock, minutes } from "@jetlag/time";
import type { CardDefId } from "../catalog/card-schema.ts";
import type { DeckConfig } from "../catalog/deck-builder.ts";
import { gameVisibility } from "../events.ts";
import type { Id } from "../harness.ts";
import { Rng } from "../rng.ts";
import { Simulation } from "../simulation.ts";
import type { Size } from "../units.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import {
  type GameConfig,
  initialGameState,
  type MembershipId,
  type RosterMember,
  type TeamId,
} from "../game/state.ts";
import type { TimeTrapPort } from "../powerups/ports.ts";
import type { CardsPort } from "../run/cards.ts";
import { createPlayMachine, runHiderClock } from "../run/machine.ts";
import {
  currentRun,
  defaultRunSettings,
  type GeoPoint,
  initialPlayState,
  type PlayEvent,
  type PlayIntent,
  type RunSettings,
  type StationId,
} from "../run/state.ts";
import { FakeGeo } from "./fake-geo.ts";
import type { QuestionHooks, QuestionPorts } from "./ports.ts";
import type { GeoFix, QuestionId } from "./state.ts";

export const ZONE = "Europe/Zurich";
export const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");

const team = (s: string) => s as TeamId;
const mid = (s: string) => s as MembershipId;
export const qid = (s: string) => s as QuestionId;
export const [A, B, C] = [team("A"), team("B"), team("C")];

export const HOST = mid("host"); // team A, the hider team in run 1
export const A2 = mid("a2");
export const B1 = mid("b1");
export const B2 = mid("b2");
export const C1 = mid("c1");
export const SPEC = mid("spec");

export const roster: GameConfig["roster"] = {
  teams: [A, B, C],
  members: [
    { id: HOST, teamId: A, role: "player", isHost: true },
    { id: A2, teamId: A, role: "player", isHost: false },
    { id: B1, teamId: B, role: "player", isHost: false },
    { id: B2, teamId: B, role: "player", isHost: false },
    { id: C1, teamId: C, role: "player", isHost: false },
    { id: SPEC, teamId: null, role: "spectator", isHost: false },
  ] satisfies RosterMember[],
};

const STATIONS: Record<string, GeoPoint> = {
  s1: { lat: 47.0, lon: 8.0 },
  s2: { lat: 47.01, lon: 8.0 },
  s3: { lat: 47.02, lon: 8.0 },
};
export const HIDER: GeoPoint = { lat: 47.0, lon: 8.0 };
/** 76 m east of the hider. */
export const NEAR: GeoPoint = { lat: 47.0, lon: 8.001 };

const stations = {
  center: (id: StationId) => STATIONS[id] ?? null,
  distanceMeters: (a: GeoPoint, b: GeoPoint) =>
    Math.hypot((a.lat - b.lat) * 111_000, (a.lon - b.lon) * 76_000),
};

let counter = 0;
export function intent<T extends PlayIntent["type"]>(
  type: T,
  payload: Extract<PlayIntent, { type: T }>["payload"] = {} as never,
): PlayIntent {
  return { type, payload, intentId: `i-${++counter}` } as PlayIntent;
}

export interface SetupOptions {
  size?: Size;
  settings?: Partial<RunSettings>;
  hooks?: QuestionHooks;
  /** Cards in the run's deck. Without it the machine has no deck port. */
  deck?: Readonly<Record<CardDefId, number>>;
  /** The game's RNG seed byte. */
  seed?: number;
  /** The Time Trap pass-through classifier (RULES-11a). */
  timeTraps?: TimeTrapPort;
}

/** The RNG the scenario deck port uses, for tests that predict a pick. */
export const rngOf = (seed = 7) => new Rng(new Uint8Array(32).fill(seed));

export function setup(options: SetupOptions = {}) {
  const clock = new FakeClock(T0);
  const geo = new FakeGeo();
  const ports: QuestionPorts = {
    geo,
    ...(options.hooks === undefined ? {} : { hooks: options.hooks }),
  };
  const deck: DeckConfig | undefined = options.deck === undefined
    ? undefined
    : {
      entries: Object.entries(options.deck).map(([defId, count]) => ({
        defId,
        count,
      })),
    };
  const cards: CardsPort | undefined = deck === undefined
    ? undefined
    : { rng: rngOf(options.seed), deck, curseLocked: () => false };
  const machine = createPlayMachine(stations, {
    questions: ports,
    ...(cards === undefined ? {} : { cards }),
    ...(options.timeTraps === undefined
      ? {}
      : { timeTraps: options.timeTraps }),
  });
  const initial = initialPlayState(
    initialGameState({
      roster,
      timeZone: ZONE,
      schedule: [],
      hardOutAt: null,
      hardOutRunPolicy: "score_as_found",
    }),
    defaultRunSettings(options.size ?? "S", "metric", options.settings),
  );
  const sim = new Simulation(machine, initial, clock, "game-1" as Id<"Game">);
  return { clock, geo, ports, sim, machine, initial };
}

export type Sim = ReturnType<typeof setup>["sim"];
export type Actor = MembershipId | "system";

export function ok(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

export function code(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

export const run = (sim: Sim) => currentRun(sim.state)!;
export const questions = (sim: Sim) => run(sim).questions;
export const last = (sim: Sim) => questions(sim).at(-1)!;
export const eventsOf = (sim: Sim, type: PlayEvent["type"]) =>
  sim.events.filter((e) => e.type === type);

/** Game started, the hider hid at once, seeking begins after the hiding period. */
export function toSeeking(options: SetupOptions = {}) {
  const t = setup(options);
  ok(
    t.sim,
    intent("StartGame", {
      hidingOrder: [A, B, C],
      rngSeedCommitment: "abc",
      startLocation: null,
    }),
    HOST,
  );
  ok(t.sim, intent("StartHidingPeriod"), HOST);
  ok(
    t.sim,
    intent("DeclareStation", { stationId: "s1" as StationId, anchorFix: null }),
    HOST,
  );
  t.sim.advance(
    options.size === "L"
      ? minutes(180)
      : options.size === "M"
      ? minutes(60)
      : minutes(30),
  );
  if (run(t.sim).phase !== "seeking") throw new Error("not seeking");
  return t;
}

export const fixAt = (
  at: Temporal.Instant,
  p: GeoPoint,
  accuracyM = 5,
): GeoFix => ({ ...p, accuracyM, fixAt: at });

export type T = ReturnType<typeof toSeeking>;
export const now = (t: T) => t.clock.now();
export const seekStart = (t: T) => run(t.sim).seekingStartedAt!;

/** Seekers ask `catalogId` from NEAR; the hider's pinned fix is at HIDER. */
export function ask(
  t: T,
  catalogId: string,
  extra: Record<string, unknown> = {},
  actor: Actor = B1,
) {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(now(t), NEAR),
      manualPin: false,
      hiderFix: fixAt(now(t), HIDER),
      ...extra,
    } as never),
    actor,
  );
}

export function askOk(
  t: T,
  catalogId: string,
  extra: Record<string, unknown> = {},
) {
  const r = ask(t, catalogId, extra);
  if (!r.ok) throw new Error(`ask rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

export function askCode(
  t: T,
  catalogId: string,
  extra: Record<string, unknown> = {},
  actor: Actor = B1,
) {
  const r = ask(t, catalogId, extra, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

export function send(
  t: T,
  payload: Record<string, unknown>,
  actor: Actor = HOST,
  questionId: QuestionId = last(t.sim).id,
) {
  return t.sim.submit(
    intent("SendAnswer", { questionId, ...payload } as never),
    actor,
  );
}

export const sendComputed = (t: T, extra: Record<string, unknown> = {}) =>
  send(t, { how: "computed", answerFix: fixAt(now(t), HIDER), ...extra });

export function sendOk(r: ReturnType<typeof send>) {
  if (!r.ok) throw new Error(`send rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}

export function sendCode(r: ReturnType<typeof send>) {
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

export const mins = (d: Temporal.Duration) => d.total({ unit: "minute" });
export const hiderClock = (t: T, at: Temporal.Instant) =>
  mins(runHiderClock(t.sim.state, run(t.sim), at));

export function pause(t: T): void {
  ok(
    t.sim,
    { type: "Pause", payload: { reason: "safety" }, intentId: "pause" },
    B1,
  );
}

export function resume(t: T): void {
  ok(t.sim, intent("ApproveResume"), B1);
  ok(t.sim, intent("ApproveResume"), HOST);
}

/** Events as one viewer class sees them, without the ones it does not get. */
export function project(
  sim: Sim,
  viewer: Viewer,
  revealed = false,
) {
  const state = revealed
    ? { ...NO_REVEALS, revealedRuns: new Set([run(sim).id]) }
    : NO_REVEALS;
  return sim.events.flatMap((e) => {
    const p = gameVisibility.project(e, viewer, state);
    return p === null ? [] : [p];
  });
}

/** The hider draws the first cards of the deck into the hand. */
export function drawAll(t: T, n: number): void {
  ok(
    t.sim,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" as never },
      draw: n,
      keep: "all",
    }),
    "system",
  );
}

/** The id of the card with this def in the hider's hand. */
export const handCard = (t: T, defId: string) =>
  run(t.sim).deck.hand.find((c) => c.defId === defId)!.id;

/** The hider draws the Move card (a deck of just that card) and plays it. */
export function playMove(t: T): string[] {
  drawAll(t, 1);
  return ok(t.sim, intent("PlayMove", { cardId: handCard(t, "move") }), HOST);
}
