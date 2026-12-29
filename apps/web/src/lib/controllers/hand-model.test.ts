import {
  type CardInstance,
  emptyDeck,
  type PlayState,
  type RunRecord,
} from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { deriveHand } from "./hand-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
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

const card = (id: string, defId: string) => ({ id, defId }) as CardInstance;

/** A run in `phase` whose deck holds `hand`. Only what the hand reads is real. */
function stateWith(
  hand: readonly CardInstance[],
  over: Omit<Partial<RunRecord>, "deck"> & {
    deck?: Partial<RunRecord["deck"]>;
  } = {},
): PlayState {
  const { deck, ...run } = over;
  const record = {
    id: "run_1",
    phase: "seeking",
    zones: [{}],
    moveStationDue: false,
    questions: [],
    randomizePending: null,
    endGame: null,
    move: null,
    deck: { ...emptyDeck(), hand, ...deck },
    curses: { instances: [], casting: null, diceRolls: 0 },
    ...run,
  } as unknown as RunRecord;
  return { ...initialPlayStateOf(facts), runs: [record] };
}

const ctx = { size: "S", clock: "active" } as const;

test("a hand is its cards, the limit and nothing else of the deck", () => {
  const hand = deriveHand(
    stateWith([card("c1", "tb_2_3_5"), card("c2", "veto")]),
    ctx,
  )!;
  expect(hand.cards.map((c) => c.id)).toEqual(["c1", "c2"]);
  expect(hand.limit).toBe(6);
  expect(hand.overflow).toBe(0);
});

test("a hand over the limit says how far", () => {
  const cards = Array.from(
    { length: 8 },
    (_, i) => card(`c${i}`, "tb_2_3_5"),
  );
  expect(deriveHand(stateWith(cards), ctx)!.overflow).toBe(2);
  // Expand cards raise the limit for the run.
  expect(
    deriveHand(stateWith(cards, { deck: { limitBonus: 2 } }), ctx)!.overflow,
  ).toBe(0);
});

test("cards the viewer cannot read are never shown", () => {
  const hidden = deriveHand(
    stateWith([card("h1", "hidden"), card("h2", "hidden")]),
    ctx,
  )!;
  expect(hidden.cards).toEqual([]);
});

test("time bonuses say why they cannot be played, and a curse is cast", () => {
  const hand = deriveHand(
    stateWith([card("t", "tb_2_3_5"), card("z", "curse_zoologist")]),
    ctx,
  )!;
  expect(hand.playability["t"]).toMatchObject({ playable: false });
  // A curse is cast from its own sheet: nothing blocks it here.
  expect(hand.playability["z"]).toEqual({ playable: true });
  expect(hand.plans["t"]).toBeUndefined();
  expect(hand.plans["z"]).toBeUndefined();
  // The curse has its clarification for the detail sheet.
  expect(hand.clarifications["z"]).toBeDefined();
});

test("Veto and Randomize are played from the answer sheet", () => {
  const hand = deriveHand(
    stateWith([card("v", "veto"), card("r", "randomize")]),
    ctx,
  )!;
  expect(hand.playability["v"]).toMatchObject({ playable: false });
  expect(hand.playability["r"]).toMatchObject({ playable: false });
  expect(hand.plans["v"]).toBeUndefined();
  expect(hand.answerCards).toEqual([]);

  // With a question waiting, Play goes to its page.
  const waiting = deriveHand(
    stateWith([card("v", "veto"), card("r", "randomize")], {
      questions: [{ id: "q1", status: "pending" }] as never,
    }),
    ctx,
  )!;
  expect(waiting.pendingQuestionId).toBe("q1");
  expect(waiting.answerCards).toEqual(["v", "r"]);
  expect(waiting.playability["v"]).toEqual({ playable: true });
  expect(waiting.plans["v"]).toBeUndefined();
});

test("Discard X, Draw Y needs X other cards", () => {
  const lone = deriveHand(stateWith([card("d", "discard2_draw3")]), ctx)!;
  expect(lone.playability["d"]).toMatchObject({ playable: false });

  const enough = deriveHand(
    stateWith([
      card("d", "discard2_draw3"),
      card("a", "tb_2_3_5"),
      card("b", "tb_4_6_10"),
    ]),
    ctx,
  )!;
  expect(enough.playability["d"]).toEqual({ playable: true });
  const plan = enough.plans["d"]!;
  expect(plan.effect).toBe("discardDraw");
  expect(plan.choice?.constraint).toEqual({ type: "count", count: 2 });
  expect(plan.choice?.cards.map((c) => c.id)).toEqual(["a", "b"]);
});

test("Draw 1, Expand 1 asks for nothing", () => {
  const hand = deriveHand(stateWith([card("e", "draw1_expand1")]), ctx)!;
  expect(hand.plans["e"]?.effect).toBe("draw");
  expect(hand.plans["e"]?.choice).toBeUndefined();
});

test("no draw while Empty Mind forbids it", () => {
  const hand = deriveHand(
    stateWith([card("e", "draw1_expand1")], {
      deck: {
        modifiers: {
          noMoreDraws: true,
          chaliceCharges: 0,
          divineBlessing: false,
        },
      },
    }),
    ctx,
  )!;
  expect(hand.playability["e"]).toMatchObject({ playable: false });
});

test("Move has its window and discards the whole hand", () => {
  const hand = deriveHand(
    stateWith([card("m", "move"), card("a", "tb_2_3_5")]),
    ctx,
  )!;
  const plan = hand.plans["m"]!;
  expect(plan.effect).toBe("move");
  expect(plan.moveWindow?.total({ unit: "minutes" })).toBe(10);
  expect(plan.hand.map((c) => c.id)).toEqual(["m", "a"]);
});

test("Move is not played in the end game, in a window, or owing a station", () => {
  const cards = [card("m", "move")];
  const blocked = (over: Partial<RunRecord>) =>
    deriveHand(stateWith(cards, over), ctx)!.playability["m"];
  expect(
    blocked({
      endGame: {
        startedAt: Temporal.Instant.from("2026-12-26T10:00:00Z"),
      } as never,
    }),
  )
    .toMatchObject({ playable: false });
  expect(blocked({ move: {} as never })).toMatchObject({ playable: false });
  expect(blocked({ moveStationDue: true })).toMatchObject({ playable: false });
  expect(blocked({})).toEqual({ playable: true });
});

test("nothing is played before seeking or while the game is paused", () => {
  const cards = [card("e", "draw1_expand1")];
  expect(
    deriveHand(stateWith(cards, { phase: "hiding_period" }), ctx)!
      .playability["e"],
  ).toMatchObject({ playable: false });
  expect(
    deriveHand(stateWith(cards), { size: "S", clock: "paused" })!
      .playability["e"],
  ).toMatchObject({ playable: false });
});

test("Duplicate lists what it can copy and why the rest cannot be", () => {
  const hand = deriveHand(
    stateWith([
      card("dup", "duplicate"),
      card("mv", "move"),
      card("tb", "tb_2_3_5"),
      card("vt", "veto"),
    ]),
    ctx,
  )!;
  const plan = hand.plans["dup"]!;
  expect(plan.effect).toBe("duplicate");
  expect(Object.keys(plan.copies ?? {})).toEqual(["mv"]);
  expect(Object.keys(plan.choice?.ineligible ?? {}).sort()).toEqual([
    "tb",
    "vt",
  ]);
  // Nothing to copy: no play.
  const none = deriveHand(
    stateWith([card("dup", "duplicate"), card("tb", "tb_2_3_5")]),
    ctx,
  )!;
  expect(none.playability["dup"]).toMatchObject({ playable: false });
  expect(none.plans["dup"]).toBeUndefined();
});

test("a copy of a card that discards first asks for the cards to discard", () => {
  const hand = deriveHand(
    stateWith([
      card("dup", "duplicate"),
      card("d", "discard1_draw2"),
      card("x", "tb_2_3_5"),
    ]),
    ctx,
  )!;
  const copy = hand.plans["dup"]!.copies?.["d"];
  expect(copy?.effect).toBe("discardDraw");
  expect(copy?.choice?.cards.map((c) => c.id)).toEqual(["x"]);
});

test("a draw offer is shown with its round and what to keep", () => {
  const state = stateWith([card("a", "tb_2_3_5")], {
    deck: {
      offer: {
        id: "offer_1",
        source: { kind: "powerup", cardId: "p" },
        revealed: [card("n1", "veto"), card("n2", "tb_2_3_5")],
        keep: 1,
        sequenceIndex: 2,
        sequenceLength: 3,
        createdAt: Temporal.Instant.from("2026-12-26T10:00:00Z"),
        pickBy: null,
      } as never,
    },
  });
  const offer = deriveHand(state, ctx)!.offer!;
  expect(offer.drawn.map((c) => c.id)).toEqual(["n1", "n2"]);
  expect(offer.keep).toBe(1);
  expect(offer.mode).toBe("normal");
  expect(offer.round).toEqual({ index: 2, total: 3 });
  expect(offer.handCount).toBe(1);

  const all = stateWith([], {
    deck: {
      offer: {
        id: "offer_2",
        source: { kind: "powerup", cardId: "p" },
        revealed: [card("n1", "veto")],
        keep: 1,
        sequenceIndex: 1,
        sequenceLength: 1,
        createdAt: Temporal.Instant.from("2026-12-26T10:00:00Z"),
        pickBy: null,
      } as never,
    },
  });
  expect(deriveHand(all, ctx)!.offer!.mode).toBe("keepAll");
});
