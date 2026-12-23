// Powerups and the Move window (01 §2.7, §4.6, §5.3, §6.5, §8.2): Veto,
// Randomize, Discard X Draw Y, the Expand cards, Duplicate and Move.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { CardId } from "../deck/state.ts";
import { handLimit } from "../deck/state.ts";
import {
  currentZone,
  openMoveWindow,
  outageGraceIntent,
} from "../run/state.ts";
import { randomizePool } from "../questions/rules.ts";
import {
  askOk,
  B1,
  code,
  eventsOf,
  fixAt,
  HIDER,
  hiderClock,
  HOST,
  intent,
  last,
  now,
  ok,
  pause,
  project,
  questions,
  resume,
  rngOf,
  run,
  sendComputed,
  sendOk,
  type SetupOptions,
  toSeeking,
} from "../questions/scenario.ts";
import type { T } from "../questions/scenario.ts";
import { randomizeCounter } from "./engine.ts";

// The scenario needs a deck port; the hand is then set by hand.
const DECK = { tb_2_3_5: 1 };

function seeking(options: SetupOptions = {}): T {
  return toSeeking({ deck: DECK, ...options });
}

/** Sets the hider's hand and the top of the draw pile. */
function setDeck(t: T, hand: readonly string[], pile: readonly string[] = []) {
  const make = (prefix: string, defIds: readonly string[]) =>
    defIds.map((defId, i) => ({ id: `${prefix}-${i + 1}` as CardId, defId }));
  const id = run(t.sim).id;
  t.sim.state = {
    ...t.sim.state,
    runs: t.sim.state.runs.map((r) =>
      r.id === id
        ? {
          ...r,
          deck: {
            ...r.deck,
            hand: make("h", hand),
            drawPile: make("p", pile),
            discardPile: [],
          },
        }
        : r
    ),
  };
}

const hand = (t: T) => run(t.sim).deck.hand;
const handDefs = (t: T) => hand(t).map((c) => c.defId);
const cardId = (t: T, defId: string, nth = 0) =>
  hand(t).filter((c) => c.defId === defId)[nth]!.id;
const idsOf = (t: T, ...defIds: string[]) => defIds.map((d) => cardId(t, d));

function submit(
  t: T,
  type: Parameters<typeof intent>[0],
  payload: Record<string, unknown>,
  actor: typeof HOST | typeof B1 = HOST,
) {
  return t.sim.submit(intent(type, payload as never), actor);
}

const types = (r: ReturnType<typeof submit>) =>
  r.ok ? r.events.map((e) => e.type) : [`rejected: ${r.error.code}`];
const rejection = (r: ReturnType<typeof submit>) =>
  r.ok ? "accepted" : r.error.code;

const hiderFix = (t: T) => fixAt(now(t), HIDER);

describe("veto", () => {
  test("closes the pending question, spends the card, gives no reward", () => {
    const t = seeking();
    setDeck(t, ["veto", "tb_2_3_5"]);
    askOk(t, "radar.r1");
    t.sim.advance(minutes(2));
    const r = submit(t, "PlayVeto", {
      cardId: cardId(t, "veto"),
      questionId: last(t.sim).id,
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "QuestionVetoed",
    ]);
    expect(last(t.sim)).toMatchObject({ status: "closed", outcome: "vetoed" });
    expect(handDefs(t)).toEqual(["tb_2_3_5"]);
    expect(run(t.sim).deck.discardPile.map((c) => c.defId)).toEqual(["veto"]);
    expect(eventsOf(t.sim, "QuestionRewardEarned")).toHaveLength(0);
    // The veto counts as asked: asking again costs more (§4.5).
    askOk(t, "radar.r1");
    expect(last(t.sim).repetition).toBe(2);
  });

  test("the card is public, the hand is not", () => {
    const t = seeking();
    setDeck(t, ["veto", "tb_2_3_5"]);
    askOk(t, "radar.r1");
    submit(t, "PlayVeto", {
      cardId: cardId(t, "veto"),
      questionId: last(t.sim).id,
    });
    const seen = project(t.sim, { class: "seeker_side" });
    const played = seen.find((e) => e.type === "PowerupPlayed")!;
    expect(played.view).toBe("full");
    expect(played.payload).toMatchObject({ defId: "veto", isPublic: true });
    // Seekers get the hand size and nothing else.
    const discarded = seen.find((e) => e.type === "CardsDiscarded")!;
    expect(discarded.view).toBe("redacted");
    expect(discarded.payload).toEqual({ handSize: 1 });
    const vetoed = seen.find((e) => e.type === "QuestionVetoed")!;
    expect(vetoed.payload).toEqual({ questionId: "run-1-q1" });
  });

  test("refused plays leave the card in the hand", () => {
    const t = seeking();
    setDeck(t, ["veto", "randomize"]);
    askOk(t, "radar.r1");
    const q = last(t.sim).id;
    const veto = cardId(t, "veto");
    expect(
      rejection(submit(t, "PlayVeto", { cardId: veto, questionId: q }, B1)),
    )
      .toBe("error.not_hider_team");
    expect(
      rejection(
        submit(t, "PlayVeto", { cardId: "nope" as CardId, questionId: q }),
      ),
    ).toBe("error.card_not_in_hand");
    expect(
      rejection(
        submit(t, "PlayVeto", {
          cardId: cardId(t, "randomize"),
          questionId: q,
        }),
      ),
    ).toBe("error.wrong_card");
    expect(
      rejection(
        submit(t, "PlayVeto", { cardId: veto, questionId: "nope" as never }),
      ),
    ).toBe("error.unknown_question");
    // Past the deadline the hider must answer late (E-12).
    t.sim.advance(minutes(6));
    expect(rejection(submit(t, "PlayVeto", { cardId: veto, questionId: q })))
      .toBe("error.response_window_closed");
    expect(handDefs(t)).toEqual(["veto", "randomize"]);
    // An answered question cannot be vetoed either.
    sendOk(sendComputed(t));
    expect(rejection(submit(t, "PlayVeto", { cardId: veto, questionId: q })))
      .toBe("error.question_not_open");
  });
});

describe("randomize", () => {
  test("the server draws the pick from the pool with its RNG (§4.6, §8.4)", () => {
    const t = seeking();
    setDeck(t, ["randomize"]);
    askOk(t, "radar.r1");
    const original = last(t.sim);
    const pool = randomizePool(t.sim.state, run(t.sim), original, t.ports);
    const expected = rngOf().stream("randomize", 0).pick(pool);
    const r = submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: original.id,
      hiderFix: hiderFix(t),
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
    ]);
    expect(questions(t.sim)[0]).toMatchObject({ outcome: "randomized_away" });
    expect(last(t.sim)).toMatchObject({
      catalogId: expected,
      replacedQuestionId: original.id,
      repetition: 1,
    });
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      pick: expected,
      poolSize: pool.length,
      roll: null,
      via: "card",
    });
    expect(hand(t)).toHaveLength(0);
    // The original does not count as asked (§4.5).
    expect(randomizeCounter(t.sim.state)).toBe(1);
  });

  test("each pick uses the next counter", () => {
    const t = seeking();
    setDeck(t, ["randomize", "randomize"]);
    askOk(t, "radar.r1");
    const play = () => {
      const q = last(t.sim);
      const pool = randomizePool(t.sim.state, run(t.sim), q, t.ports);
      const expected = rngOf().stream(
        "randomize",
        randomizeCounter(t.sim.state),
      )
        .pick(pool);
      ok(
        t.sim,
        intent("PlayRandomize", {
          cardId: hand(t)[0]!.id,
          questionId: q.id,
          hiderFix: hiderFix(t),
        }),
        HOST,
      );
      expect(last(t.sim).catalogId).toBe(expected);
    };
    play();
    play();
    expect(randomizeCounter(t.sim.state)).toBe(2);
  });

  /** A room with a physical die and few enough radars left for a d6. */
  function dice(settings: SetupOptions["settings"] = { diceMode: "physical" }) {
    const t = seeking({
      settings,
      hooks: {
        banned: (_s, def) =>
          def.category === "radar" &&
          !["radar.r1", "radar.r2", "radar.r3", "radar.r4", "radar.r5"]
            .includes(def.id),
      },
    });
    setDeck(t, ["randomize"]);
    askOk(t, "radar.r1");
    return t;
  }
  const roll = (t: T, n: number, actor: typeof HOST | typeof B1 = B1) =>
    submit(t, "EnterRandomizeRoll", { roll: n }, actor);

  test("physical dice: the hider plays, the seekers enter the roll", () => {
    const t = dice();
    const q = last(t.sim);
    const pool = randomizePool(t.sim.state, run(t.sim), q, t.ports);
    expect(pool).toEqual(["radar.r2", "radar.r3", "radar.r4", "radar.r5"]);
    const r = submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: q.id,
      hiderFix: hiderFix(t),
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "RandomizeRollRequested",
    ]);
    // The card is spent, the question waits and stays the same one.
    expect(hand(t)).toHaveLength(0);
    expect(run(t.sim).randomizePending).toMatchObject({
      questionId: q.id,
      stage: "roll",
      pool,
    });
    expect(last(t.sim)).toMatchObject({ id: q.id, status: "pending" });
    // The hider cannot enter the roll; only a seeker can, in range.
    expect(rejection(roll(t, 3, HOST))).toBe("error.not_a_seeker");
    expect(rejection(roll(t, 0))).toBe("error.invalid_roll");
    expect(rejection(roll(t, 5))).toBe("error.invalid_roll");
    expect(
      rejection(submit(t, "SubmitRandomizeRadius", {
        customRadius: { unit: "km", value: 3 },
      }, B1)),
    ).toBe("error.no_pending_radius");
    expect(types(roll(t, 3))).toEqual([
      "QuestionRandomized",
      "QuestionAsked",
      "AnswerComputed",
    ]);
    expect(last(t.sim).catalogId).toBe("radar.r4");
    expect(run(t.sim).randomizePending).toBeNull();
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      roll: 3,
      pick: "radar.r4",
      poolSize: 4,
    });
    expect(rejection(roll(t, 1))).toBe("error.no_pending_randomize");
  });

  test("while the roll is out the question is frozen", () => {
    const t = dice();
    const q = last(t.sim);
    t.sim.advance(minutes(1));
    const left = t.sim.nextDeadline()!;
    expect(left.kind).toBe("question_reminder");
    submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: q.id,
      hiderFix: hiderFix(t),
    });
    // No timer at all, however long the seekers take.
    expect(t.sim.nextDeadline()).toBeUndefined();
    t.sim.advance(minutes(30));
    expect(eventsOf(t.sim, "QuestionDeadlinePassed")).toHaveLength(0);
    // Nothing else can be done with the question meanwhile.
    expect(rejection(sendComputed(t))).toBe("error.randomize_pending");
    expect(
      rejection(submit(t, "AskQuestion", {
        catalogId: "radar.r2",
        askFix: fixAt(now(t), HIDER),
        manualPin: false,
        hiderFix: null,
      }, B1)),
    ).toBe("error.question_pending");
    // An outage changes nothing: there is nothing to extend.
    ok(
      t.sim,
      outageGraceIntent({ from: now(t).subtract(minutes(5)), to: now(t) }),
      "system",
    );
    expect(run(t.sim).randomizePending).not.toBeNull();
    expect(eventsOf(t.sim, "QuestionDeadlinesExtended")).toHaveLength(0);
    // The replacement gets a full new deadline from the roll.
    roll(t, 1);
    expect(last(t.sim).deadline).toMatchObject({
      startedAt: now(t),
      duration: minutes(5),
    });
  });

  test("a waiting Randomize takes no second card and no veto", () => {
    const t = dice();
    setDeck(t, ["randomize", "randomize", "veto"]);
    const q = last(t.sim).id;
    const [first, second] = hand(t).map((c) => c.id);
    ok(
      t.sim,
      intent("PlayRandomize", {
        cardId: first!,
        questionId: q,
        hiderFix: hiderFix(t),
      }),
      HOST,
    );
    expect(
      rejection(submit(t, "PlayRandomize", {
        cardId: second!,
        questionId: q,
        hiderFix: hiderFix(t),
      })),
    ).toBe("error.randomize_pending");
    expect(
      rejection(submit(t, "PlayVeto", {
        cardId: cardId(t, "veto"),
        questionId: q,
      })),
    ).toBe("error.randomize_pending");
  });

  test("seekers and hider see the right parts of the roll request", () => {
    const t = dice();
    submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: last(t.sim).id,
      hiderFix: hiderFix(t),
    });
    const seen = project(t.sim, { class: "seeker_side" }).find((e) =>
      e.type === "RandomizeRollRequested"
    )!;
    expect(seen.view).toBe("redacted");
    expect(Object.keys(seen.payload as object).sort()).toEqual([
      "pool",
      "questionId",
    ]);
  });

  test("the die is the room's choice: required, optional or refused", () => {
    const play = (t: T, extra: object = {}) =>
      submit(t, "PlayRandomize", {
        cardId: cardId(t, "randomize"),
        questionId: last(t.sim).id,
        hiderFix: hiderFix(t),
        ...extra,
      });
    const server = dice({ diceMode: "server" });
    expect(rejection(play(server, { physicalDice: true }))).toBe(
      "error.dice_mode_server",
    );
    expect(types(play(server))).toContain("QuestionRandomized");
    // `either`: the hider says whether the seekers roll.
    const either = dice({ diceMode: "either" });
    expect(types(play(either, { physicalDice: true }))).toContain(
      "RandomizeRollRequested",
    );
    // A pool above 6 is always the server's.
    const big = seeking({ settings: { diceMode: "physical" } });
    setDeck(big, ["randomize"]);
    askOk(big, "radar.r1");
    expect(types(play(big))).toContain("QuestionRandomized");
    const big2 = seeking({ settings: { diceMode: "either" } });
    setDeck(big2, ["randomize"]);
    askOk(big2, "radar.r1");
    expect(rejection(play(big2, { physicalDice: true }))).toBe(
      "error.dice_pool_too_large",
    );
  });

  test("an empty pool cannot be played", () => {
    const t = seeking({
      hooks: {
        banned: (_s, def) => def.category === "radar" && def.id !== "radar.r1",
      },
    });
    setDeck(t, ["randomize"]);
    askOk(t, "radar.r1");
    expect(
      rejection(submit(t, "PlayRandomize", {
        cardId: cardId(t, "randomize"),
        questionId: last(t.sim).id,
        hiderFix: hiderFix(t),
      })),
    ).toBe("error.randomize_pool_empty");
    expect(handDefs(t)).toEqual(["randomize"]);
  });

  test("radar.choose waits for the seekers' distance, and the deadline starts then (E-53)", () => {
    const t = seeking({
      settings: { randomizeIncludesCustomRadar: true },
      hooks: {
        banned: (_s, def) =>
          def.category === "radar" &&
          !["radar.r1", "radar.choose"].includes(def.id),
      },
    });
    setDeck(t, ["randomize"]);
    askOk(t, "radar.r1");
    const q = last(t.sim);
    const r = submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: q.id,
      hiderFix: hiderFix(t),
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "RandomizeRadiusRequested",
    ]);
    expect(run(t.sim).randomizePending).toMatchObject({
      stage: "radius",
      pick: "radar.choose",
    });
    t.sim.advance(minutes(20));
    expect(last(t.sim)).toMatchObject({ id: q.id, status: "pending" });
    expect(rejection(roll(t, 1))).toBe("error.no_pending_roll");
    expect(
      rejection(submit(t, "SubmitRandomizeRadius", {
        customRadius: { unit: "mi", value: 3 },
      }, B1)),
    ).toBe("error.custom_radius_invalid");
    expect(
      rejection(submit(t, "SubmitRandomizeRadius", {
        customRadius: { unit: "km", value: 3 },
      }, HOST)),
    ).toBe("error.not_a_seeker");
    ok(
      t.sim,
      intent("SubmitRandomizeRadius", {
        customRadius: { unit: "km", value: 3 },
      }),
      B1,
    );
    expect(last(t.sim)).toMatchObject({
      catalogId: "radar.choose",
      customRadius: { unit: "km", value: 3 },
      deadline: { startedAt: now(t), duration: minutes(5) },
    });
    expect(run(t.sim).randomizePending).toBeNull();
  });

  test("a physical roll that lands on radar.choose goes on to the distance", () => {
    const t = seeking({
      settings: { randomizeIncludesCustomRadar: true, diceMode: "physical" },
      hooks: {
        banned: (_s, def) =>
          def.category === "radar" &&
          !["radar.r1", "radar.r2", "radar.choose"].includes(def.id),
      },
    });
    setDeck(t, ["randomize"]);
    askOk(t, "radar.r1");
    ok(
      t.sim,
      intent("PlayRandomize", {
        cardId: cardId(t, "randomize"),
        questionId: last(t.sim).id,
        hiderFix: hiderFix(t),
      }),
      HOST,
    );
    // The pool is [radar.r2, radar.choose].
    expect(types(roll(t, 2))).toEqual(["RandomizeRadiusRequested"]);
    expect(run(t.sim).randomizePending).toMatchObject({
      stage: "radius",
      roll: 2,
    });
    ok(
      t.sim,
      intent("SubmitRandomizeRadius", {
        customRadius: { unit: "km", value: 2 },
      }),
      B1,
    );
    expect(eventsOf(t.sim, "QuestionRandomized")[0]!.payload).toMatchObject({
      roll: 2,
      pick: "radar.choose",
    });
  });

  test("a Randomize that waits ends with the run", () => {
    const t = dice();
    submit(t, "PlayRandomize", {
      cardId: cardId(t, "randomize"),
      questionId: last(t.sim).id,
      hiderFix: hiderFix(t),
    });
    ok(t.sim, intent("ClaimFound"), B1);
    ok(t.sim, intent("ConfirmFound"), HOST);
    expect(run(t.sim).randomizePending).toBeNull();
  });
});

describe("discard and draw, expand", () => {
  const PILE = [
    "tb_6_9_15",
    "tb_6_9_15",
    "tb_8_12_20",
    "tb_8_12_20",
    "tb_12_18_30",
  ];

  test("Discard 2 Draw 3 discards the chosen cards, then draws", () => {
    const t = seeking();
    setDeck(t, ["discard2_draw3", "tb_2_3_5", "x_nothing", "tb_4_6_10"], PILE);
    const r = submit(t, "PlayDrawPowerup", {
      cardId: cardId(t, "discard2_draw3"),
      discardIds: idsOf(t, "tb_2_3_5", "x_nothing"),
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "DrawQueued",
      "CardsDrawnDirect",
    ]);
    expect(handDefs(t)).toEqual([
      "tb_4_6_10",
      "tb_6_9_15",
      "tb_6_9_15",
      "tb_8_12_20",
    ]);
    expect(run(t.sim).deck.discardPile.map((c) => c.defId)).toEqual([
      "discard2_draw3",
      "tb_2_3_5",
      "x_nothing",
    ]);
    // Silent: seekers learn nothing but the hand size.
    const seen = project(t.sim, { class: "seeker_side" });
    expect(seen.map((e) => e.type)).not.toContain("PowerupPlayed");
    for (const type of ["CardsDiscarded", "CardsDrawnDirect"]) {
      const e = seen.find((p) => p.type === type)!;
      expect(Object.keys(e.payload as object)).toEqual(["handSize"]);
    }
  });

  test("needs exactly X other cards, from the hand", () => {
    const t = seeking();
    setDeck(t, ["discard2_draw3", "tb_2_3_5", "tb_4_6_10"], PILE);
    const card = cardId(t, "discard2_draw3");
    const [a, b] = idsOf(t, "tb_2_3_5", "tb_4_6_10");
    const play = (discardIds: CardId[]) =>
      rejection(submit(t, "PlayDrawPowerup", { cardId: card, discardIds }));
    expect(play([a!])).toBe("error.discard_count");
    expect(play([a!, a!])).toBe("error.discard_invalid");
    expect(play([a!, card])).toBe("error.card_not_in_hand");
    expect(play([a!, "nope" as CardId])).toBe("error.card_not_in_hand");
    expect(play([a!, b!])).toBe("accepted");
  });

  test("not once drawing is over (Empty Mind cost)", () => {
    const t = seeking();
    setDeck(t, ["discard1_draw2", "tb_2_3_5"], PILE);
    ok(
      t.sim,
      intent("SetRewardModifier", { modifier: "no_more_draws" }),
      "system",
    );
    expect(
      rejection(submit(t, "PlayDrawPowerup", {
        cardId: cardId(t, "discard1_draw2"),
        discardIds: idsOf(t, "tb_2_3_5"),
      })),
    ).toBe("error.no_more_draws");
  });

  test("Discard 3 Draw 4 and the other card in the hand must differ", () => {
    const t = seeking();
    setDeck(
      t,
      ["x_discard3_draw4", "tb_2_3_5", "tb_4_6_10", "x_nothing"],
      PILE,
    );
    ok(
      t.sim,
      intent("PlayDrawPowerup", {
        cardId: cardId(t, "x_discard3_draw4"),
        discardIds: idsOf(t, "tb_2_3_5", "tb_4_6_10", "x_nothing"),
      }),
      HOST,
    );
    expect(hand(t)).toHaveLength(4);
  });

  test("Draw 1 Expand 1 and Draw 2 Expand 2 raise the limit for the run", () => {
    const t = seeking();
    setDeck(t, ["draw1_expand1", "x_draw2_expand2"], PILE);
    expect(handLimit(run(t.sim).deck)).toBe(6);
    const r = submit(t, "PlayDrawPowerup", {
      cardId: cardId(t, "draw1_expand1"),
      discardIds: [],
    });
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "HandLimitChanged",
      "DrawQueued",
      "CardsDrawnDirect",
    ]);
    expect(handLimit(run(t.sim).deck)).toBe(7);
    expect(hand(t)).toHaveLength(2);
    ok(
      t.sim,
      intent("PlayDrawPowerup", {
        cardId: cardId(t, "x_draw2_expand2"),
        discardIds: [],
      }),
      HOST,
    );
    expect(handLimit(run(t.sim).deck)).toBe(9);
    expect(hand(t)).toHaveLength(3);
    expect(eventsOf(t.sim, "HandLimitChanged").map((e) => e.payload)).toEqual([
      { delta: 1, unlimited: false, cause: "draw1_expand1" },
      { delta: 2, unlimited: false, cause: "x_draw2_expand2" },
    ]);
  });

  test("a full hand does not stop the draw of an Expand card", () => {
    const t = seeking();
    setDeck(
      t,
      [
        "draw1_expand1",
        "tb_2_3_5",
        "tb_2_3_5",
        "tb_2_3_5",
        "tb_2_3_5",
        "x_nothing",
      ],
      PILE,
    );
    ok(
      t.sim,
      intent("PlayDrawPowerup", {
        cardId: cardId(t, "draw1_expand1"),
        discardIds: [],
      }),
      HOST,
    );
    expect(hand(t)).toHaveLength(6);
    expect(run(t.sim).deck.offer).toBeNull();
  });
});

describe("duplicate", () => {
  test("copies a Veto: the Duplicate is spent, the Veto stays", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "veto"]);
    askOk(t, "radar.r1");
    const r = submit(t, "PlayDuplicate", {
      cardId: cardId(t, "duplicate"),
      targetCardId: cardId(t, "veto"),
      questionId: last(t.sim).id,
    });
    expect(types(r)).toEqual([
      "DuplicatePlayed",
      "CardsDiscarded",
      "QuestionVetoed",
    ]);
    expect(handDefs(t)).toEqual(["veto"]);
    expect(last(t.sim).outcome).toBe("vetoed");
    // A copy of a public card is public.
    const seen = project(t.sim, { class: "seeker_side" });
    expect(seen.find((e) => e.type === "DuplicatePlayed")!.payload)
      .toMatchObject(
        { copiedDefId: "veto" },
      );
  });

  test("copies Randomize with its own arguments", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "randomize"]);
    askOk(t, "radar.r1");
    ok(
      t.sim,
      intent("PlayDuplicate", {
        cardId: cardId(t, "duplicate"),
        targetCardId: cardId(t, "randomize"),
        questionId: last(t.sim).id,
        hiderFix: hiderFix(t),
      }),
      HOST,
    );
    expect(questions(t.sim)[0]!.outcome).toBe("randomized_away");
    expect(handDefs(t)).toEqual(["randomize"]);
  });

  test("a copy of a silent card is silent", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "discard1_draw2", "tb_2_3_5"], [
      "tb_6_9_15",
      "tb_6_9_15",
    ]);
    ok(
      t.sim,
      intent("PlayDuplicate", {
        cardId: cardId(t, "duplicate"),
        targetCardId: cardId(t, "discard1_draw2"),
        discardIds: idsOf(t, "tb_2_3_5"),
      }),
      HOST,
    );
    expect(handDefs(t)).toEqual(["discard1_draw2", "tb_6_9_15", "tb_6_9_15"]);
    const dup = eventsOf(t.sim, "DuplicatePlayed")[0]!;
    expect(dup.visibility).toBe("hider_team");
    expect(
      project(t.sim, { class: "seeker_side" }).map((e) => e.type),
    ).not.toContain("DuplicatePlayed");
  });

  test("only a card that can be played, and not itself", () => {
    const t = seeking();
    const curse = "curse_zoologist";
    setDeck(t, [
      "duplicate",
      "duplicate",
      "tb_2_3_5",
      "x_nothing",
      "x_time_trap",
      curse,
    ]);
    const dup = hand(t)[0]!.id;
    const play = (targetCardId: CardId) =>
      rejection(submit(t, "PlayDuplicate", { cardId: dup, targetCardId }));
    expect(play(dup)).toBe("error.card_not_in_hand");
    expect(play("nope" as CardId)).toBe("error.card_not_in_hand");
    expect(play(hand(t)[1]!.id)).toBe("error.duplicate_target_invalid");
    expect(play(cardId(t, "tb_2_3_5"))).toBe("error.duplicate_target_invalid");
    expect(play(cardId(t, "x_nothing"))).toBe("error.duplicate_target_invalid");
    // TODO(RULES-09, RULES-11a): curses and Time Trap.
    expect(play(cardId(t, "x_time_trap"))).toBe("error.card_not_playable_yet");
    expect(
      rejection(
        submit(t, "PlayVeto", { cardId: dup, questionId: "q" as never }),
      ),
    ).toBe("error.wrong_card");
    expect(
      rejection(
        submit(t, "PlayDuplicate", {
          cardId: cardId(t, "x_nothing"),
          targetCardId: cardId(t, "tb_2_3_5"),
        }),
      ),
    ).toBe("error.wrong_card");
  });

  test("a copy of Move discards the whole hand, the original Move too (E-35)", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "move", "tb_2_3_5"]);
    const r = submit(t, "PlayDuplicate", {
      cardId: cardId(t, "duplicate"),
      targetCardId: cardId(t, "move"),
    });
    expect(types(r)).toEqual([
      "DuplicatePlayed",
      "CardsDiscarded",
      "MoveStarted",
    ]);
    expect(hand(t)).toHaveLength(0);
    expect(run(t.sim).deck.discardPile).toHaveLength(3);
    expect(openMoveWindow(run(t.sim))).toBeDefined();
  });
});

describe("move", () => {
  const S2 = { stationId: "s2", anchorFix: null };

  function moved(extra: readonly string[] = ["tb_2_3_5"]) {
    const t = seeking();
    t.sim.advance(minutes(3));
    setDeck(t, ["move", ...extra]);
    const start = now(t);
    const r = submit(t, "PlayMove", { cardId: cardId(t, "move") });
    return { t, start, r };
  }
  test("opens the window: hand discarded, original station public", () => {
    const { t, start, r } = moved();
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "MoveStarted",
    ]);
    expect(hand(t)).toHaveLength(0);
    expect(run(t.sim).deck.discardPile.map((c) => c.defId).sort()).toEqual([
      "move",
      "tb_2_3_5",
    ]);
    const started = eventsOf(t.sim, "MoveStarted")[0]!;
    expect(started.payload).toEqual({
      originalStation: "s1",
      duration: minutes(10),
    });
    expect(run(t.sim).move).toMatchObject({
      startedAt: start,
      originalStation: "s1",
      declared: null,
    });
    expect(t.sim.nextDeadline()).toEqual({
      at: start.add(minutes(10)),
      kind: "move_end",
    });
    // Seekers see the original station and the window, and a hand of 0.
    const seen = project(t.sim, { class: "seeker_side" });
    expect(seen.find((e) => e.type === "MoveStarted")!.payload).toMatchObject({
      originalStation: "s1",
    });
    expect(seen.find((e) => e.type === "PowerupPlayed")!.payload).toMatchObject(
      {
        defId: "move",
      },
    );
    expect(
      seen.filter((e) => e.type === "CardsDiscarded").at(-1)!.payload,
    ).toEqual({ handSize: 0 });
  });

  test("the hider clock is paused and the seekers are frozen", () => {
    const { t, start } = moved();
    expect(hiderClock(t, start)).toBe(3);
    t.sim.advance(minutes(6));
    expect(hiderClock(t, now(t))).toBe(3);
    expect(
      rejection(submit(t, "AskQuestion", {
        catalogId: "radar.r1",
        askFix: fixAt(now(t), HIDER),
        manualPin: false,
        hiderFix: null,
      }, B1)),
    ).toBe("error.move_window_active");
    expect(
      rejection(submit(t, "StartThermometer", {
        catalogId: "thermometer.t1",
        startFix: fixAt(now(t), HIDER),
        manualPin: false,
      }, B1)),
    ).toBe("error.move_window_active");
  });

  test("declaring the new station: must differ, may change until the end", () => {
    const { t, start } = moved();
    const declare = (payload: object, actor: typeof HOST | typeof B1 = HOST) =>
      submit(t, "DeclareStation", payload as never, actor);
    expect(rejection(declare({ stationId: "s1", anchorFix: null }))).toBe(
      "error.station_same_as_original",
    );
    expect(rejection(declare({ stationId: "zz", anchorFix: null }))).toBe(
      "error.unknown_station",
    );
    expect(rejection(declare(S2, B1))).toBe("error.not_hider_team");
    expect(types(declare(S2))).toEqual(["MoveStationDeclared"]);
    expect(run(t.sim).move!.declared).toBe("s2");
    // The zone has not changed yet, and seekers cannot see the declaration.
    expect(currentZone(run(t.sim))!.stationId).toBe("s1");
    t.sim.advance(minutes(4));
    expect(types(declare({ stationId: "s3", anchorFix: null }))).toEqual([
      "MoveStationDeclared",
    ]);
    expect(
      project(t.sim, { class: "seeker_side" }).map((e) => e.type),
    ).not.toContain("MoveStationDeclared");
    // The window ends: the zone moves to the last declaration.
    t.sim.advance(minutes(6));
    const end = start.add(minutes(10));
    const ended = t.sim.events.slice(-2);
    expect(ended.map((e) => e.type)).toEqual(["MoveEnded", "ZoneChanged"]);
    expect(ended[0]!.payload).toEqual({ endedAt: end });
    const r = run(t.sim);
    expect(r.move).toBeNull();
    expect(r.exclusions.moveWindows).toEqual([{ start, end }]);
    expect(currentZone(r)).toMatchObject({
      stationId: "s3",
      cause: "move",
      validFrom: end,
      radiusFactor: 1,
    });
    // Seekers learn that the zone moved, not where to.
    const zone = project(t.sim, { class: "seeker_side" })
      .filter((e) => e.type === "ZoneChanged").at(-1)!;
    expect(zone.payload).toEqual({
      validFrom: end,
      radiusFactor: 1,
      cause: "move",
    });
    // The seekers are free again.
    expect(askOk(t, "radar.r1")).toContain("QuestionAsked");
  });

  test("the hider clock runs again after the window", () => {
    const { t } = moved();
    t.sim.advance(minutes(12));
    // 3 minutes before the window, none in it, 2 after.
    expect(hiderClock(t, now(t))).toBe(5);
  });

  test("a window without a station leaves the obligation (§2.7)", () => {
    const { t } = moved();
    t.sim.advance(minutes(10));
    expect(t.sim.events.at(-1)!.type).toBe("MoveEnded");
    expect(run(t.sim).moveStationDue).toBe(true);
    expect(currentZone(run(t.sim))!.stationId).toBe("s1");
    expect(
      rejection(
        submit(t, "DeclareStation", { stationId: "s1", anchorFix: null }),
      ),
    ).toBe("error.station_same_as_original");
    const r = submit(t, "DeclareStation", S2);
    expect(types(r)).toEqual(["HiderStationDeclared", "ZoneChanged"]);
    expect(currentZone(run(t.sim))).toMatchObject({
      stationId: "s2",
      cause: "move",
    });
    expect(run(t.sim).moveStationDue).toBe(false);
    expect(
      rejection(
        submit(t, "DeclareStation", { stationId: "s3", anchorFix: null }),
      ),
    ).toBe("error.station_locked");
  });

  test("the new zone keeps the radius factor (E-29)", () => {
    const t = seeking();
    const id = run(t.sim).id;
    t.sim.state = {
      ...t.sim.state,
      runs: t.sim.state.runs.map((r) =>
        r.id === id
          ? { ...r, zones: r.zones.map((z) => ({ ...z, radiusFactor: 0.5 })) }
          : r
      ),
    };
    setDeck(t, ["move"]);
    ok(t.sim, intent("PlayMove", { cardId: cardId(t, "move") }), HOST);
    ok(t.sim, intent("DeclareStation", S2 as never), HOST);
    t.sim.advance(minutes(10));
    expect(currentZone(run(t.sim))!.radiusFactor).toBe(0.5);
  });

  test("a pause stops the window; an outage does not extend it (R15)", () => {
    const { t, start } = moved();
    t.sim.advance(minutes(4));
    pause(t);
    expect(t.sim.nextDeadline()).toBeUndefined();
    t.sim.advance(minutes(30));
    resume(t);
    expect(t.sim.nextDeadline()).toEqual({
      at: now(t).add(minutes(6)),
      kind: "move_end",
    });
    const due = t.sim.nextDeadline()!.at;
    // A downtime window around the end changes nothing.
    ok(
      t.sim,
      outageGraceIntent({ from: now(t).add(minutes(1)), to: due }),
      "system",
    );
    expect(t.sim.nextDeadline()).toEqual({ at: due, kind: "move_end" });
    expect(start.until(due).total({ unit: "minute" })).toBeGreaterThan(10);
  });

  test("rules for playing it", () => {
    const t = seeking();
    setDeck(t, ["move", "move", "tb_2_3_5"]);
    const [m1, m2] = hand(t).slice(0, 2).map((c) => c.id);
    expect(rejection(submit(t, "PlayMove", { cardId: m1! }, B1))).toBe(
      "error.not_hider_team",
    );
    expect(
      rejection(submit(t, "PlayMove", { cardId: cardId(t, "tb_2_3_5") })),
    ).toBe("error.wrong_card");
    expect(rejection(submit(t, "PlayMove", { cardId: m1! }))).toBe("accepted");
    // The hand went with it; a second Move in the same window is not there.
    expect(rejection(submit(t, "PlayMove", { cardId: m2! }))).toBe(
      "error.card_not_in_hand",
    );
  });

  test("not while a window is open, and not in the end game", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "move", "duplicate", "move"]);
    const [d1, , d2, m2] = hand(t).map((c) => c.id);
    ok(t.sim, intent("DeclareEndGame", { hidingSpot: null }), HOST);
    expect(rejection(submit(t, "PlayMove", { cardId: cardId(t, "move") })))
      .toBe("error.move_in_end_game");
    expect(
      rejection(
        submit(t, "PlayDuplicate", { cardId: d1!, targetCardId: m2! }),
      ),
    ).toBe("error.move_in_end_game");
    expect(d2).toBeDefined();
  });

  test("not twice at once", () => {
    const t = seeking();
    setDeck(t, ["move", "duplicate"]);
    ok(t.sim, intent("PlayMove", { cardId: cardId(t, "move") }), HOST);
    // A draw offer could refill the hand during the window; fake that.
    setDeck(t, ["duplicate", "move"]);
    expect(
      rejection(submit(t, "PlayMove", { cardId: cardId(t, "move") })),
    ).toBe("error.move_window_active");
  });

  test("not outside seeking", () => {
    const t = seeking();
    ok(t.sim, intent("ClaimFound"), B1);
    setDeck(t, ["move"]);
    expect(
      rejection(submit(t, "PlayMove", { cardId: cardId(t, "move") })),
    ).toBe("error.run_not_seeking");
  });

  test("the hider cannot declare the end game during the window", () => {
    const { t } = moved();
    expect(
      rejection(submit(t, "DeclareEndGame", { hidingSpot: null })),
    ).toBe("error.move_window_active");
  });

  test("a pending question stays answerable and keeps its time (E-3)", () => {
    const t = seeking();
    t.sim.advance(minutes(1));
    askOk(t, "radar.r1");
    t.sim.advance(minutes(2));
    setDeck(t, ["move"]);
    ok(t.sim, intent("PlayMove", { cardId: cardId(t, "move") }), HOST);
    t.sim.advance(minutes(9));
    expect(last(t.sim).status).toBe("pending");
    sendOk(sendComputed(t));
    expect(last(t.sim).outcome).toBe("answered");
  });

  test("the window ends with the run", () => {
    const { t } = moved();
    t.sim.advance(minutes(2));
    ok(t.sim, intent("ClaimFound"), B1);
    ok(t.sim, intent("ConfirmFound"), HOST);
    const r = run(t.sim);
    expect(r.move).toBeNull();
    expect(openMoveWindow(r)).toBeUndefined();
    expect(r.exclusions.moveWindows).toHaveLength(1);
    expect(r.exclusions.moveWindows[0]!.end).not.toBeNull();
  });
});

describe("plays are for the hider team while seeking", () => {
  test("a seeker or a spectator cannot play, and nothing without a hand", () => {
    const t = seeking();
    expect(
      code(t.sim, intent("PlayMove", { cardId: "x" as CardId }), B1),
    ).toBe("error.not_hider_team");
    expect(
      code(t.sim, intent("PlayMove", { cardId: "x" as CardId }), HOST),
    ).toBe("error.card_not_in_hand");
  });
});
