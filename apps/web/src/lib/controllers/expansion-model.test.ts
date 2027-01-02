// The expansion's screens (SCR-17): Time Traps, the hider's secrets, the
// deck operations and the Long Shot guess, from a folded state.
import type { StreamItem } from "@jetlag/api/realtime";
import type { OutboxRecord } from "@jetlag/client";
import {
  type CardInstance,
  emptyDeck,
  type PlayState,
  type RunRecord,
} from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { deriveCast } from "./curse-model.ts";
import {
  deriveLongShot,
  deriveObligation,
  deriveSecrets,
} from "./expansion-model.ts";
import { handLinesOf } from "./game-end-model.ts";
import { deriveHand } from "./hand-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";
import { deriveTraps, trapStationStates, trapStatusOf } from "./trap-model.ts";

const facts: RoomFacts = {
  settings: {
    size: "M",
    units: "metric",
    expansion: true,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_a",
  teams: [{ id: "tem_1", name: "Reds", color: "red" }],
  members: [
    { membershipId: "mbr_a", displayName: "A", teamId: "tem_1", isHost: true },
  ],
  hidingOrder: ["tem_1"],
};

const T0 = Temporal.Instant.from("2027-01-01T10:00:00Z");
const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
const card = (id: string, defId: string) => ({ id, defId }) as CardInstance;

function stateWith(over: Partial<RunRecord> = {}): PlayState {
  const record = {
    id: "run_1",
    phase: "seeking",
    zones: [{}],
    moveStationDue: false,
    questions: [],
    randomizePending: null,
    endGame: null,
    move: null,
    seekingStartedAt: T0,
    stoppedAt: null,
    exclusions: { moveWindows: [], overdueQuestions: [] },
    timeTraps: [],
    deck: emptyDeck(),
    curses: { instances: [], casting: null, diceRolls: 0 },
    scoring: { awards: [], watches: [], assignments: [], score: null },
    ...over,
  } as unknown as RunRecord;
  return { ...initialPlayStateOf(facts), runs: [record] };
}

const trap = (id: string, stationId: string, over = {}) => ({
  id,
  stationId,
  placedAt: T0,
  placedAtHiderClock: minutes(0),
  interval: minutes(30),
  step: minutes(6),
  triggeredAt: null,
  triggeredBy: null,
  valueAtTrigger: null,
  ...over,
});

const names = (id: string) =>
  ({ s1: "Larvotto", s2: "Fontvieille" })[id as "s1"];

test("a Time Trap grows by its step for every interval of the hider clock", () => {
  const state = stateWith({ timeTraps: [trap("t1", "s1")] as never });
  const at = (m: number) =>
    deriveTraps(state, T0.add({ minutes: m }), names).traps[0]!.value;
  expect(at(29).total("minute")).toBe(0);
  expect(at(30).total("minute")).toBe(6);
  expect(at(95).total("minute")).toBe(18);
});

test("a triggered trap keeps its value, and only live traps mark the map and the strip", () => {
  const state = stateWith({
    timeTraps: [
      trap("t1", "s1"),
      trap("t2", "s2", {
        triggeredAt: T0.add({ minutes: 40 }),
        valueAtTrigger: minutes(6),
      }),
    ] as never,
  });
  const model = deriveTraps(state, T0.add({ minutes: 200 }), names);
  expect(model.traps.map((t) => [t.id, t.triggered])).toEqual([
    ["t1", false],
    ["t2", true],
  ]);
  expect(model.traps[1]!.value.total("minute")).toBe(6);
  expect(model.live).toBe(1);
  expect([...trapStationStates(model.stations)]).toEqual([["s1", "timeTrap"]]);
  expect(model.strip).toMatchObject({ kind: "timeTraps", count: 1 });
});

test("no traps, no strip item and no marks", () => {
  const model = deriveTraps(stateWith(), T0, names);
  expect(model.traps).toEqual([]);
  expect(model.strip).toBeUndefined();
  expect(model.stations.size).toBe(0);
});

test("a claim on its way is pending, and a refused one says why", () => {
  const record = (status: string, extra = {}) =>
    ({
      type: "TriggerTimeTrap",
      status,
      subject: "t1",
      ...extra,
    }) as unknown as OutboxRecord;
  expect(trapStatusOf([record("queued")]).pending).toEqual(["t1"]);
  const refused = trapStatusOf([
    record("rejected", {
      problem: { code: "x", params: { rule: "error.time_trap_triggered" } },
    }),
  ]);
  expect(refused.pending).toEqual([]);
  expect(refused.refused).toBeDefined();
});

test("a Time Trap is played with a station, and a Duplicate can copy it", () => {
  const state = stateWith({
    deck: {
      ...emptyDeck(),
      hand: [card("a", "x_time_trap"), card("b", "duplicate")],
    },
  });
  const hand = deriveHand(state, { size: "M", clock: "active" })!;
  expect(hand.playability["a"]).toEqual({ playable: true });
  expect(hand.plans["a"]).toMatchObject({ effect: "timeTrap" });
  // The copy is one of the cards the Duplicate can take.
  expect(hand.plans["b"]?.copies?.["a"]).toMatchObject({ effect: "timeTrap" });
});

test("a Time Trap cannot be placed before seeking", () => {
  const state = stateWith({
    phase: "hiding_period",
    deck: { ...emptyDeck(), hand: [card("a", "x_time_trap")] },
  });
  const hand = deriveHand(state, { size: "M", clock: "active" })!;
  expect(hand.playability["a"]).toMatchObject({ playable: false });
});

test("the Gilded Inquiry asks for a question and Passenger Princess for a seeker", () => {
  const state = stateWith({
    deck: {
      ...emptyDeck(),
      hand: [
        card("g", "x_curse_gilded_inquiry"),
        card("p", "x_curse_passenger_princess"),
      ],
    },
  });
  const model = deriveCast(state, { size: "M", clock: "active" })!;
  const params = (id: string) =>
    model.options.find((o) => o.card.id === id)!.plan.params;
  expect(params("g")).toContain("secret");
  expect(params("p")).toContain("member");
});

test("a kept Empty Mind is cast from where it lies, ahead of the hand", () => {
  const state = stateWith({
    deck: {
      ...emptyDeck(),
      castNow: [card("e", "x_curse_empty_mind")],
      hand: [card("h", "curse_zoologist")],
    },
  });
  const model = deriveCast(state, { size: "M", clock: "active" })!;
  expect(model.now).toBe("e");
  expect(model.options.map((o) => o.card.id)).toEqual(["e", "h"]);
  const hand = deriveHand(state, { size: "M", clock: "active" })!;
  expect(hand.castNow.map((c) => c.id)).toEqual(["e"]);
});

function curse(id: string, defId: string, special: unknown) {
  return { id, defId, status: "active", special };
}

test("the hider's secrets: a prediction, the Gilded question and the lie", () => {
  const state = stateWith({
    curses: {
      instances: [
        curse("c1", "x_curse_soothsayer", {
          kind: "prediction",
          predicted: "radar.r1",
          records: [{ hit: true }, { hit: false }, { hit: false }],
        }),
        curse("c2", "x_curse_gilded_inquiry", {
          kind: "secret_trap",
          secret: "radar.r2",
          removed: null,
        }),
        curse("c3", "x_curse_trickster", {
          kind: "lie_allowance",
          remaining: 2,
          covered: [],
          used: false,
        }),
      ],
      casting: null,
      diceRolls: 0,
    } as never,
  });
  expect(deriveSecrets(state)).toEqual({
    predictions: [
      { curseId: "c1", predicted: "radar.r1", hits: 1, misses: 2 },
    ],
    gilded: [{ curseId: "c2", secret: "radar.r2", triggered: false }],
    tricksters: [{ curseId: "c3", remaining: 2, used: false }],
  });
});

const item = (type: string, data: unknown): StreamItem =>
  ({
    type,
    runId: "run_1",
    view: "full",
    data,
    seq: 1,
  }) as unknown as StreamItem;

test("an open reorder or search shows the cards its event revealed", () => {
  const reorder = stateWith({
    deck: {
      ...emptyDeck(),
      reorder: { curseId: "c1", count: 2 },
    } as never,
  });
  const cards = [card("a", "tb_2_3_5"), card("b", "veto")];
  expect(deriveObligation(reorder, "M", [])).toBeUndefined();
  const open = deriveObligation(reorder, "M", [
    item("DeckReorderOpened", { curseId: "c1", cards }),
  ]);
  expect(open).toMatchObject({ kind: "reorder" });
  expect(open?.cards.map((c) => c.id)).toEqual(["a", "b"]);

  const search = stateWith({
    deck: { ...emptyDeck(), search: { curseId: "c2", picks: 3 } } as never,
  });
  expect(
    deriveObligation(search, "M", [
      item("DeckSearchOpened", { curseId: "c2", picks: 3, cards }),
    ]),
  ).toMatchObject({ kind: "search", picks: 3 });
});

test("the Long Shot guess is open for its window and closed once it is judged", () => {
  const long = (outcome: string | null) =>
    stateWith({
      curses: {
        instances: [
          curse("c1", "x_curse_long_shot", {
            kind: "long_shot",
            window: { startedAt: T0, duration: minutes(5) },
            extension: minutes(0),
            outcome,
          }),
        ],
        casting: null,
        diceRolls: 0,
      } as never,
    });
  expect(deriveLongShot(long(null), T0.add({ minutes: 2 }))?.curseId).toBe(
    "c1",
  );
  expect(deriveLongShot(long(null), T0.add({ minutes: 6 }))).toBeUndefined();
  expect(deriveLongShot(long("wrong"), T0.add({ minutes: 2 }))).toBeUndefined();
});

test("a cast condition's label gets the card's limit for the size of the game", () => {
  const state = stateWith({
    deck: { ...emptyDeck(), hand: [card("l", "x_curse_long_shot")] },
  });
  const model = deriveCast(state, { size: "M", clock: "active" })!;
  const [condition] = model.options[0]!.plan.conditions;
  expect(condition?.id).toBe("seekers_near_hider");
  expect(condition?.label.params).toHaveProperty("distance");
});

test("the score breakdown lists each card that counted, and a percentage is a share of the base time", () => {
  const run = stateWith({
    deck: {
      ...emptyDeck(),
      hand: [
        card("a", "tb_2_3_5"),
        card("b", "x_tb_pct_10"),
        card("c", "x_tb_pct_5"),
        card("hidden", "hidden"),
      ],
    },
  }).runs[0]!;
  const score = {
    hiderClock: Temporal.Duration.from({ hours: 2 }),
    seventhSeal: Temporal.Duration.from({ hours: 0 }),
    base: Temporal.Duration.from({ hours: 2 }),
    awards: Temporal.Duration.from({ hours: 0 }),
    handBonus: minutes(0),
  };
  const lines = handLinesOf(run, "M", score);
  expect(lines.map((l) => [l.kind, l.percent])).toEqual([
    ["fixed", undefined],
    ["percent", 10],
    ["percent", 5],
  ]);
  // 10% and 5% of two hours, not stacked on each other.
  expect(lines[1]!.value.total("minute")).toBe(12);
  expect(lines[2]!.value.total("minute")).toBe(6);
  // Without the hand terms (a seeker before the reveal) there are no lines.
  const { handBonus: _, ...hidden } = score;
  expect(handLinesOf(run, "M", hidden)).toEqual([]);
});
