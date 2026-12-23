// The deck and scoring inside the play machine: the shuffle at run start,
// rewards, settlement, the score and the standings (RULES-07).
import { FakeClock, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { CardDefId } from "../catalog/card-schema.ts";
import type { DeckConfig } from "../catalog/deck-builder.ts";
import { gameVisibility } from "../events.ts";
import type { CardId, DeckIntent } from "../deck/state.ts";
import type { RewardInput } from "../deck/rewards.ts";
import type { Id } from "../harness.ts";
import { Rng } from "../rng.ts";
import { Simulation } from "../simulation.ts";
import { NO_REVEALS } from "../visibility.ts";
import {
  type GameConfig,
  initialGameState,
  type MembershipId,
  type RosterMember,
  type TeamId,
} from "../game/state.ts";
import { type CardsPort, runResults, standingsOf } from "./cards.ts";
import { createPlayMachine } from "./machine.ts";
import {
  currentRun,
  defaultRunSettings,
  initialPlayState,
  type PlayIntent,
  type RunSettings,
  type StationId,
} from "./state.ts";

const ZONE = "Europe/Zurich";
const T0 = Temporal.Instant.from("2026-12-23T08:00:00Z");
const team = (s: string) => s as TeamId;
const mid = (s: string) => s as MembershipId;
const [A, B, C] = [team("A"), team("B"), team("C")];
const HOST = mid("host"); // team A, hides first
const B1 = mid("b1");
const C1 = mid("c1");

const roster: GameConfig["roster"] = {
  teams: [A, B, C],
  members: [
    { id: HOST, teamId: A, role: "player", isHost: true },
    { id: B1, teamId: B, role: "player", isHost: false },
    { id: C1, teamId: C, role: "player", isHost: false },
  ] satisfies RosterMember[],
};

const STATIONS = { s1: { lat: 47.0, lon: 8.0 } };
const stations = {
  center: (id: StationId) => STATIONS[id as "s1"] ?? null,
  distanceMeters: () => 0,
};

const seedOf = (n: number) => new Uint8Array(32).fill(n);

function deckOf(counts: Record<CardDefId, number>): DeckConfig {
  return {
    entries: Object.entries(counts).map(([defId, count]) => ({ defId, count })),
  };
}

const BONUS_DECK = deckOf({
  tb_4_6_10: 1,
  tb_6_9_15: 1,
  x_tb_pct_10: 1,
  duplicate: 1,
});

function setup(
  deck: DeckConfig | null = BONUS_DECK,
  over: Partial<GameConfig> = {},
  settings: Partial<RunSettings> = {},
  seed = 7,
) {
  const port: CardsPort | undefined = deck === null ? undefined : {
    rng: new Rng(seedOf(seed)),
    deck,
    curseLocked: () => false,
  };
  const machine = createPlayMachine(
    stations,
    port === undefined ? {} : { cards: port },
  );
  const clock = new FakeClock(T0);
  const sim = new Simulation(
    machine,
    initialPlayState(
      initialGameState({
        roster,
        timeZone: ZONE,
        schedule: [],
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
        ...over,
      }),
      defaultRunSettings("S", "metric", settings),
    ),
    clock,
    "game-1" as Id<"Game">,
  );
  return { sim, clock };
}
type Sim = ReturnType<typeof setup>["sim"];
type Actor = MembershipId | "system";

let counter = 0;
function intent<T extends PlayIntent["type"]>(
  type: T,
  payload: Extract<PlayIntent, { type: T }>["payload"] = {} as never,
): PlayIntent {
  return { type, payload, intentId: `i-${++counter}` } as PlayIntent;
}
function ok(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (!r.ok) throw new Error(`rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
}
function code(sim: Sim, i: PlayIntent, actor: Actor) {
  const r = sim.submit(i, actor);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
}

const run = (sim: Sim) => currentRun(sim.state)!;
const iso = (d: Temporal.Duration) => d.toString();

function start(sim: Sim) {
  return ok(
    sim,
    intent("StartGame", {
      hidingOrder: [A, B, C],
      rngSeedCommitment: "abc",
      startLocation: null,
    }),
    HOST,
  );
}

/** Hide, then the hiding period ends and seeking starts. */
function toSeeking(sim: Sim, hider: MembershipId = HOST) {
  ok(sim, intent("StartHidingPeriod"), hider);
  ok(
    sim,
    intent("DeclareStation", {
      stationId: "s1" as StationId,
      anchorFix: null,
    }),
    hider,
  );
  sim.advance(minutes(30));
}

/** Found after `after` of seeking. */
function found(sim: Sim, hider: MembershipId, seeker: MembershipId, after = 5) {
  sim.advance(minutes(after));
  ok(sim, intent("ClaimFound"), seeker);
  ok(sim, intent("ConfirmFound"), hider);
}

const question = (over: Partial<RewardInput> = {}): RewardInput => ({
  questionId: "q1" as Id<"Question">,
  category: "radar",
  repetition: 1,
  answeredLate: false,
  vetoed: false,
  rewardForfeited: false,
  soothsayer: null,
  ...over,
});

function deckIntent<T extends DeckIntent["type"]>(
  type: T,
  payload: Extract<DeckIntent, { type: T }>["payload"],
): PlayIntent {
  return intent(type, payload as never);
}

/** The hider draws the whole deck, so the hand is known. */
function drawAll(sim: Sim, n = 4) {
  ok(
    sim,
    deckIntent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" as CardId },
      draw: n,
      keep: "all",
    }),
    "system",
  );
}

const handOf = (sim: Sim, defId: string) =>
  run(sim).deck.hand.find((c) => c.defId === defId)!.id;

describe("the shuffle at the start of a run (01 §5.6, §8.4)", () => {
  test("every run gets its own shuffled deck, right after planning starts", () => {
    const { sim } = setup();
    expect(start(sim)).toEqual([
      "GameStarted",
      "RunPlanningStarted",
      "DeckShuffled",
    ]);
    expect(run(sim).deck.drawPile).toHaveLength(4);
    expect(run(sim).deck.hand).toEqual([]);
    expect(sim.events.at(-1)).toMatchObject({
      runId: "run-1",
      visibility: "server_only",
    });
  });

  test("the order comes from the seed", () => {
    const order = (seed: number) => {
      const { sim } = setup(
        deckOf({ tb_2_3_5: 25, tb_4_6_10: 15, tb_6_9_15: 10 }),
        {},
        {},
        seed,
      );
      start(sim);
      return run(sim).deck.drawPile.map((c) => `${c.id}=${c.defId}`).join();
    };
    expect(order(1)).toBe(order(1));
    expect(order(1)).not.toBe(order(2));
  });

  test("the next run is shuffled again with its own purpose", () => {
    const big = deckOf({ tb_2_3_5: 10, tb_4_6_10: 10, tb_6_9_15: 10 });
    const { sim } = setup(big);
    start(sim);
    toSeeking(sim);
    found(sim, HOST, B1);
    expect(ok(sim, intent("ScoreRun"), "system")).toEqual([
      "RunScored",
      "RunRevealed",
      "HiderTeamAssigned",
      "RunPlanningStarted",
      "DeckShuffled",
    ]);
    const [first, second] = sim.state.runs;
    expect(second!.deck.drawPile).toHaveLength(30);
    expect(second!.deck.hand).toEqual([]);
    expect(second!.deck.drawPile.map((c) => c.id)).not.toEqual(
      first!.deck.drawPile.map((c) => c.id),
    );
    expect(second!.deck.drawPile[0]!.id.startsWith("run-2:")).toBe(true);
  });

  test("without a deck port the machine still plays and scores an empty hand", () => {
    const { sim } = setup(null);
    expect(start(sim)).toEqual(["GameStarted", "RunPlanningStarted"]);
    toSeeking(sim);
    expect(
      code(sim, deckIntent("EarnReward", question()), "system"),
    ).toBe("error.cards_unavailable");
    found(sim, HOST, B1);
    ok(sim, intent("ScoreRun"), "system");
    expect(iso(sim.state.runs[0]!.scoring.score!.total)).toBe("PT5M");
  });
});

describe("rewards in a run", () => {
  function seeking() {
    const t = setup(deckOf({ tb_2_3_5: 12 }));
    start(t.sim);
    toSeeking(t.sim);
    return t.sim;
  }

  test("only the system sends rewards, and only while seeking", () => {
    const { sim } = setup();
    start(sim);
    expect(
      code(sim, deckIntent("EarnReward", question()), "system"),
    ).toBe("error.run_not_in_progress");
    toSeeking(sim);
    expect(code(sim, deckIntent("EarnReward", question()), HOST)).toBe(
      "error.system_only",
    );
  });

  test("an answered question opens an offer; only the hider team picks", () => {
    const sim = seeking();
    expect(ok(sim, deckIntent("EarnReward", question()), "system")).toEqual([
      "RewardPlanned",
      "DrawOfferCreated",
    ]);
    const offer = run(sim).deck.offer!;
    expect(offer.revealed).toHaveLength(2);
    const pick = deckIntent("ResolveDrawOffer", {
      offerId: offer.id,
      keep: [offer.revealed[0]!.id],
    });
    expect(code(sim, pick, B1)).toBe("error.not_hider_team");
    expect(ok(sim, pick, HOST)).toEqual(["DrawOfferResolved"]);
    expect(run(sim).deck.hand).toHaveLength(1);
  });

  test("a reward and a discard are blocked while the game is paused", () => {
    const sim = seeking();
    ok(sim, deckIntent("EarnReward", question()), "system");
    ok(sim, intent("Pause", { reason: "safety" }), HOST);
    const offer = run(sim).deck.offer!;
    expect(
      code(
        sim,
        deckIntent("ResolveDrawOffer", {
          offerId: offer.id,
          keep: [offer.revealed[0]!.id],
        }),
        HOST,
      ),
    ).toBe("error.game_paused");
  });

  test("a late answer gives nothing but is recorded", () => {
    const sim = seeking();
    expect(
      ok(
        sim,
        deckIntent("EarnReward", question({ answeredLate: true })),
        "system",
      ),
    ).toEqual(["RewardPlanned"]);
    expect(run(sim).deck.offer).toBeNull();
  });
});

describe("settlement and the score", () => {
  /** A hider with the whole bonus deck in hand, found after 5 minutes. */
  function settled() {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    found(t.sim, HOST, B1);
    expect(run(t.sim).phase).toBe("settlement");
    return t.sim;
  }

  test("Duplicate at the end of the round copies the highest bonus", () => {
    const sim = settled();
    ok(sim, intent("ScoreRun"), "system");
    const score = sim.state.runs[0]!.scoring.score!;
    // S game, H = 5 min. 4 + 6 + 10% of 5 min (30 s) + the Duplicate's 6.
    expect(iso(score.base)).toBe("PT5M");
    expect(iso(score.handFixed)).toBe("PT10M");
    expect(iso(score.handPct)).toBe("PT30S");
    expect(iso(score.duplicate)).toBe("PT6M");
    expect(iso(score.total)).toBe("PT21M30S");
    expect(score.duplicateAssignments).toHaveLength(1);
  });

  test("the hider may point the Duplicate at another bonus", () => {
    const sim = settled();
    const copy = intent("AssignDuplicate", {
      duplicateCardId: handOf(sim, "duplicate"),
      copiesCardId: handOf(sim, "tb_4_6_10"),
    });
    expect(code(sim, copy, B1)).toBe("error.not_hider_team");
    expect(ok(sim, copy, HOST)).toEqual(["DuplicateAssigned"]);
    expect(
      code(
        sim,
        intent("AssignDuplicate", {
          duplicateCardId: handOf(sim, "duplicate"),
          copiesCardId: handOf(sim, "duplicate"),
        }),
        HOST,
      ),
    ).toBe("error.not_a_time_bonus");
    expect(
      code(
        sim,
        intent("AssignDuplicate", {
          duplicateCardId: handOf(sim, "tb_4_6_10"),
          copiesCardId: handOf(sim, "tb_6_9_15"),
        }),
        HOST,
      ),
    ).toBe("error.not_a_duplicate");
    ok(sim, intent("ScoreRun"), "system");
    expect(iso(sim.state.runs[0]!.scoring.score!.duplicate)).toBe("PT4M");
    expect(iso(sim.state.runs[0]!.scoring.score!.total)).toBe("PT19M30S");
  });

  test("assigning is only possible in settlement", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    expect(
      code(
        t.sim,
        intent("AssignDuplicate", {
          duplicateCardId: handOf(t.sim, "duplicate"),
          copiesCardId: handOf(t.sim, "tb_4_6_10"),
        }),
        HOST,
      ),
    ).toBe("error.run_not_in_settlement");
  });

  test("a watch must be answered before the run is scored", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    const watchId = "w1" as Id<"Watch">;
    ok(
      t.sim,
      intent("RegisterWatch", {
        watchId,
        failure: "egg_broken",
        award: minutes(5),
        defId: "curse_egg_partner",
      }),
      "system",
    );
    found(t.sim, HOST, B1);
    expect(code(t.sim, intent("ScoreRun"), "system")).toBe(
      "error.settlement_watches_open",
    );
    // The hider side can report a failure but cannot confirm "intact".
    expect(
      code(
        t.sim,
        intent("AnswerSettlementPrompt", { watchId, failed: false }),
        HOST,
      ),
    ).toBe("error.hider_cannot_confirm");
    expect(
      code(
        t.sim,
        intent("AnswerSettlementPrompt", {
          watchId: "nope" as Id<"Watch">,
          failed: true,
        }),
        B1,
      ),
    ).toBe("error.unknown_watch");
    expect(
      ok(
        t.sim,
        intent("AnswerSettlementPrompt", { watchId, failed: true }),
        B1,
      ),
    ).toEqual(["SettlementPromptAnswered", "BonusAwarded"]);
    expect(
      code(
        t.sim,
        intent("AnswerSettlementPrompt", { watchId, failed: true }),
        B1,
      ),
    ).toBe("error.watch_answered");
    ok(t.sim, intent("ScoreRun"), "system");
    expect(iso(t.sim.state.runs[0]!.scoring.score!.awards)).toBe("PT5M");
    expect(iso(t.sim.state.runs[0]!.scoring.score!.total)).toBe("PT10M");
  });

  test("an intact watch gives no award", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    const watchId = "w1" as Id<"Watch">;
    ok(
      t.sim,
      intent("RegisterWatch", {
        watchId,
        failure: "lemons_gone",
        award: minutes(3),
        defId: "curse_lemon_phylactery",
      }),
      "system",
    );
    found(t.sim, HOST, B1);
    expect(
      ok(
        t.sim,
        intent("AnswerSettlementPrompt", { watchId, failed: false }),
        B1,
      ),
    ).toEqual(["SettlementPromptAnswered"]);
    ok(t.sim, intent("ScoreRun"), "system");
    expect(iso(t.sim.state.runs[0]!.scoring.score!.total)).toBe("PT5M");
  });

  test("an open draw offer or an over-limit hand blocks scoring", () => {
    const t = setup(deckOf({ tb_2_3_5: 30 }));
    start(t.sim);
    toSeeking(t.sim);
    ok(
      t.sim,
      deckIntent("EarnReward", question({ category: "tentacle" })),
      "system",
    );
    found(t.sim, HOST, B1);
    expect(code(t.sim, intent("ScoreRun"), "system")).toBe(
      "error.settlement_draw_offer_open",
    );
    // The hider can still pick in settlement.
    const offer = run(t.sim).deck.offer!;
    ok(
      t.sim,
      deckIntent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: offer.revealed.slice(0, 2).map((c) => c.id),
      }),
      HOST,
    );
    expect(run(t.sim).deck.hand).toHaveLength(2);
    ok(t.sim, intent("ScoreRun"), "system");
  });

  test("the hand over the limit blocks scoring until the hider discards", () => {
    const t = setup(deckOf({ tb_2_3_5: 30 }));
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim, 8);
    found(t.sim, HOST, B1);
    expect(code(t.sim, intent("ScoreRun"), "system")).toBe(
      "error.settlement_hand_over_limit",
    );
    const ids = run(t.sim).deck.hand.slice(0, 2).map((c) => c.id);
    ok(t.sim, deckIntent("DiscardCards", { cardIds: ids }), HOST);
    ok(t.sim, intent("ScoreRun"), "system");
    // 6 cards of 3 minutes (size S: 2) -> 12 minutes on 5.
    expect(iso(t.sim.state.runs[0]!.scoring.score!.total)).toBe("PT17M");
  });

  test("Seventh Seal, a time trap and Tiny Home reach the score", () => {
    const t = setup(deckOf({ tb_6_9_15: 1 }));
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim, 1);
    ok(
      t.sim,
      intent("AwardBonus", {
        source: { kind: "seventh_seal" },
        amount: minutes(10),
      }),
      "system",
    );
    ok(
      t.sim,
      intent("AwardBonus", {
        source: { kind: "time_trap" },
        amount: minutes(4),
      }),
      "system",
    );
    found(t.sim, HOST, B1);
    ok(t.sim, intent("ScoreRun"), "system");
    const s = t.sim.state.runs[0]!.scoring.score!;
    expect(iso(s.seventhSeal)).toBe("PT10M");
    expect(iso(s.base)).toBe("PT15M");
    expect(iso(s.awards)).toBe("PT4M");
    expect(iso(s.total)).toBe("PT25M");
  });

  test("the score is final after the PT5M dispute window", () => {
    const sim = settled();
    ok(sim, intent("ScoreRun"), "system");
    const scoredAt = sim.events.find((e) => e.type === "RunScored")!.at;
    const first = () => sim.state.runs[0]!.scoring.score!;
    expect(first().finalizedAt).toBeNull();
    expect(sim.nextDeadline()).toMatchObject({
      kind: "score_finalize",
      at: scoredAt.add(minutes(5)),
    });
    sim.advance(minutes(4));
    expect(first().finalizedAt).toBeNull();
    sim.advance(minutes(1));
    expect(first().finalizedAt).toEqual(scoredAt.add(minutes(5)));
    expect(sim.events.at(-1)!.type).toBe("RunScoreFinalized");
    expect(iso(first().total)).toBe("PT21M30S");
    // Nothing is left to wait for in this run.
    sim.advance(minutes(30));
    expect(
      sim.events.filter((e) => e.type === "RunScoreFinalized"),
    ).toHaveLength(1);
  });

  test("only the system scores", () => {
    const sim = settled();
    expect(code(sim, intent("ScoreRun"), HOST)).toBe("error.system_only");
  });
});

describe("settlement timeout (01 §7.2)", () => {
  const defsOf = (sim: Sim) => run(sim).deck.hand.map((c) => c.defId).sort();

  /** Seeking, an open offer, then found after 5 minutes. */
  function withOpenOffer() {
    const t = setup(deckOf({ tb_2_3_5: 12 }));
    start(t.sim);
    toSeeking(t.sim);
    ok(t.sim, deckIntent("EarnReward", question()), "system");
    found(t.sim, HOST, B1);
    return t;
  }

  test("an open offer is resolved by the system after PT5M of game clock", () => {
    const { sim } = withOpenOffer();
    const endedAt = run(sim).endedAt!;
    expect(run(sim).phase).toBe("settlement");
    expect(sim.nextDeadline()).toMatchObject({
      kind: "settlement_auto",
      at: endedAt.add(minutes(5)),
    });
    sim.advance(minutes(4));
    expect(run(sim).deck.offer).not.toBeNull();
    sim.advance(minutes(1));
    const resolved = sim.events.find((e) => e.type === "DrawOfferResolved")!;
    expect(resolved).toMatchObject({
      actor: "system",
      payload: { auto: true },
    });
    expect(run(sim).deck.offer).toBeNull();
    expect(run(sim).deck.hand).toHaveLength(1);
    // Nothing is left, so no more deadline, and the run can be scored.
    expect(sim.nextDeadline()).toBeUndefined();
    ok(sim, intent("ScoreRun"), "system");
  });

  test("the hider resolving in time leaves nothing for the server", () => {
    const { sim } = withOpenOffer();
    const offer = run(sim).deck.offer!;
    ok(
      sim,
      deckIntent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: [offer.revealed[1]!.id],
      }),
      HOST,
    );
    expect(sim.nextDeadline()).toBeUndefined();
    const before = sim.events.length;
    sim.advance(minutes(10));
    expect(sim.events.slice(before)).toEqual([]);
  });

  test("an over-limit hand drops curses and powerups before time bonuses, lowest first", () => {
    const t = setup(
      deckOf({
        x_nothing: 1,
        veto: 1,
        tb_2_3_5: 4,
        tb_6_9_15: 2,
        tb_8_12_20: 1,
      }),
    );
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim, 9);
    found(t.sim, HOST, B1);
    expect(run(t.sim).deck.hand).toHaveLength(9);
    t.sim.advance(minutes(5));
    const discard = t.sim.events.find((e) =>
      e.type === "CardsDiscarded" && e.actor === "system"
    )!;
    expect(discard.payload).toMatchObject({ reason: "overflow", handSize: 6 });
    expect(defsOf(t.sim)).toEqual([
      "tb_2_3_5",
      "tb_2_3_5",
      "tb_6_9_15",
      "tb_6_9_15",
      "tb_8_12_20",
      "tb_2_3_5",
    ].sort());
    ok(t.sim, intent("ScoreRun"), "system");
  });

  test("with only time bonuses the lowest values go", () => {
    const t = setup(
      deckOf({
        tb_2_3_5: 3,
        tb_4_6_10: 2,
        tb_6_9_15: 1,
        tb_12_18_30: 1,
        x_tb_pct_10: 1,
      }),
    );
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim, 8);
    found(t.sim, HOST, B1);
    t.sim.advance(minutes(5));
    // Size S, H = 5 min: 30 s for the 10% card, so it and one 2 go first.
    expect(defsOf(t.sim)).toEqual([
      "tb_12_18_30",
      "tb_2_3_5",
      "tb_4_6_10",
      "tb_4_6_10",
      "tb_6_9_15",
      "tb_2_3_5",
    ].sort());
  });

  test("an unassigned Duplicate gets its default assignment", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    found(t.sim, HOST, B1);
    expect(t.sim.nextDeadline()!.kind).toBe("settlement_auto");
    t.sim.advance(minutes(5));
    const assigned = t.sim.events.find((e) => e.type === "DuplicateAssigned")!;
    expect(assigned.actor).toBe("system");
    expect(assigned.payload).toEqual({
      duplicateCardId: handOf(t.sim, "duplicate"),
      copiesCardId: handOf(t.sim, "tb_6_9_15"),
    });
    ok(t.sim, intent("ScoreRun"), "system");
    expect(iso(t.sim.state.runs[0]!.scoring.score!.total)).toBe("PT21M30S");
  });

  test("a Duplicate the hider already assigned is left alone", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    found(t.sim, HOST, B1);
    ok(
      t.sim,
      intent("AssignDuplicate", {
        duplicateCardId: handOf(t.sim, "duplicate"),
        copiesCardId: handOf(t.sim, "tb_4_6_10"),
      }),
      HOST,
    );
    expect(t.sim.nextDeadline()).toBeUndefined();
  });

  test("an outage extends the settlement deadline", () => {
    const { sim, clock } = withOpenOffer();
    const endedAt = run(sim).endedAt!;
    sim.advance(minutes(3));
    // The outage ended just now and started 2 minutes into settlement.
    ok(
      sim,
      deckIntent("OutageGrace", {
        from: endedAt.add(minutes(1)),
        to: clock.now(),
      }),
      "system",
    );
    expect(sim.events.at(-1)!.type).toBe("SettlementWindowExtended");
    expect(sim.nextDeadline()).toMatchObject({
      kind: "settlement_auto",
      at: endedAt.add(minutes(7)),
    });
    sim.advance(minutes(3));
    expect(run(sim).deck.offer).not.toBeNull();
    sim.advance(minutes(1));
    expect(run(sim).deck.offer).toBeNull();
  });

  test("an outage that began before settlement only counts from its start", () => {
    const { sim, clock } = withOpenOffer();
    const endedAt = run(sim).endedAt!;
    sim.advance(minutes(1));
    ok(
      sim,
      deckIntent("OutageGrace", {
        from: endedAt.subtract(minutes(10)),
        to: clock.now(),
      }),
      "system",
    );
    expect(sim.nextDeadline()!.at).toEqual(endedAt.add(minutes(6)));
  });

  test("a pause stops the settlement clock", () => {
    const { sim } = withOpenOffer();
    sim.advance(minutes(2));
    ok(sim, intent("Pause", { reason: "safety" }), HOST);
    expect(sim.nextDeadline()).toBeUndefined();
  });

  test("after the hard-out it runs on wall time", () => {
    const hardOutAt = T0.add(minutes(40)).toZonedDateTimeISO(ZONE);
    const t = setup(deckOf({ tb_2_3_5: 12 }), { hardOutAt });
    start(t.sim);
    toSeeking(t.sim);
    ok(t.sim, deckIntent("EarnReward", question()), "system");
    t.sim.advance(minutes(10));
    expect(run(t.sim).phase).toBe("settlement");
    expect(t.sim.state.game.status).toBe("completed");
    const endedAt = run(t.sim).endedAt!;
    expect(t.sim.nextDeadline()).toMatchObject({
      kind: "settlement_auto",
      at: endedAt.add(minutes(5)),
    });
    t.sim.advance(minutes(5));
    expect(run(t.sim).deck.offer).toBeNull();
    expect(run(t.sim).deck.hand).toHaveLength(1);
    ok(t.sim, intent("ScoreRun"), "system");
  });
});

describe("outage grace for draw-keep picks (PLAN R15)", () => {
  test("the pick window moves by the outage and then expires", () => {
    const { sim, clock } = setup(deckOf({ tb_2_3_5: 12 }));
    start(sim);
    toSeeking(sim);
    ok(
      sim,
      deckIntent("GrantDraw", {
        source: {
          kind: "gilded_inquiry",
          curseId: "cu1" as Id<"CurseInstance">,
        },
        draw: 3,
        keep: 1,
        pickWindow: minutes(2),
      }),
      "system",
    );
    const opened = clock.now();
    const original = opened.add(minutes(2));
    expect(sim.nextDeadline()).toMatchObject({
      kind: "draw_pick",
      at: original,
    });
    ok(
      sim,
      deckIntent("OutageGrace", {
        from: opened.add(minutes(1)),
        to: opened.add(minutes(11)),
      }),
      "system",
    );
    expect(sim.nextDeadline()).toMatchObject({
      kind: "draw_pick",
      at: original.add(minutes(10)),
    });
    sim.advance(minutes(3));
    expect(run(sim).deck.offer).not.toBeNull();
    sim.advance(minutes(9));
    expect(run(sim).deck.offer).toBeNull();
    expect(run(sim).deck.hand).toHaveLength(1);
    const resolved = sim.events.find((e) => e.type === "DrawOfferResolved")!;
    expect(resolved).toMatchObject({ actor: "timer", payload: { auto: true } });
  });
});

describe("winner of the game (01 §7.3)", () => {
  test("the best run wins; every team hid once", () => {
    const { sim } = setup(null);
    start(sim);
    const hiders: [MembershipId, MembershipId, number][] = [
      [HOST, B1, 5],
      [B1, C1, 12],
      [C1, HOST, 7],
    ];
    for (const [hider, seeker, after] of hiders) {
      toSeeking(sim, hider);
      found(sim, hider, seeker, after);
      ok(sim, intent("ScoreRun"), "system");
    }
    expect(sim.state.game.status).toBe("completed");
    const standings = standingsOf(sim.state);
    expect(standings.winners).toEqual([B]);
    expect(standings.teams.map((t) => [t.teamId, iso(t.best)])).toEqual([
      ["B", "PT12M"],
      ["C", "PT7M"],
      ["A", "PT5M"],
    ]);
  });

  test("equal runs share the win", () => {
    const { sim } = setup(null);
    start(sim);
    const hiders: [MembershipId, MembershipId][] = [
      [HOST, B1],
      [B1, C1],
      [C1, HOST],
    ];
    for (const [hider, seeker] of hiders) {
      toSeeking(sim, hider);
      found(sim, hider, seeker, 5);
      ok(sim, intent("ScoreRun"), "system");
    }
    expect(standingsOf(sim.state).winners).toEqual([A, B, C]);
  });

  test("a run that never hid counts as PT0S; a void run is left out", () => {
    const hardOutAt = T0.add(minutes(3)).toZonedDateTimeISO(ZONE);
    const { sim } = setup(null, { hardOutAt });
    start(sim);
    sim.advance(minutes(4));
    expect(run(sim).abortReason).toBe("did_not_hide");
    expect(runResults(sim.state).map((r) => [r.teamId, iso(r.total)])).toEqual([
      ["A", "PT0S"],
    ]);

    const void_ = setup(null, {
      hardOutAt: T0.add(minutes(40)).toZonedDateTimeISO(ZONE),
      hardOutRunPolicy: "void_run",
    });
    start(void_.sim);
    toSeeking(void_.sim);
    void_.sim.advance(minutes(20));
    expect(run(void_.sim).abortReason).toBe("hard_out_void");
    expect(runResults(void_.sim.state)).toEqual([]);
  });
});

describe("visibility of the score (01 §9)", () => {
  test("seekers get the public part until the run is revealed", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    found(t.sim, HOST, B1);
    ok(t.sim, intent("ScoreRun"), "system");
    const scored = t.sim.events.find((e) => e.type === "RunScored")!;
    const seekers = { class: "seeker_side" } as const;

    const early = gameVisibility.project(scored, seekers, NO_REVEALS)!;
    expect(early.view).toBe("redacted");
    const payload = early.payload as { score: Record<string, unknown> };
    expect(Object.keys(payload.score).sort()).toEqual([
      "awards",
      "base",
      "computedAt",
      "finalizedAt",
      "hiderClock",
      "seventhSeal",
    ]);
    expect(JSON.stringify(early)).not.toContain("handBonus");

    const late = gameVisibility.project(scored, seekers, {
      ...NO_REVEALS,
      revealedRuns: new Set(["run-1" as Id<"Run">]),
    })!;
    expect(late.view).toBe("revealed");
    expect(late.payload).toHaveProperty("score.handBonus");

    expect(
      gameVisibility.project(scored, { class: "hider_team" })!.view,
    ).toBe("full");
  });

  test("hand events are hider-only in the stream", () => {
    const t = setup();
    start(t.sim);
    toSeeking(t.sim);
    drawAll(t.sim);
    const direct = t.sim.events.find((e) => e.type === "CardsDrawnDirect")!;
    expect(direct.visibility).toBe("hider_team");
    const seen = gameVisibility.project(direct, { class: "seeker_side" })!;
    expect(seen.payload).toEqual({ handSize: 4 });
    expect(
      gameVisibility.project(
        t.sim.events.find((e) => e.type === "DrawQueued")!,
        { class: "seeker_side" },
      ),
    ).toBeNull();
  });
});
