// Expansion cards that are not curses (RULES-11a, 01 §3.6, §5.3, §7.1): Time
// Traps, the percentage bonuses, Discard Me, Nothing, Draw 2 Expand 2 and
// Discard 3 Draw 4, each through to the run score.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { cardDef } from "../catalog/all-cards.ts";
import type { CardId } from "../deck/state.ts";
import { handLimit } from "../deck/state.ts";
import { runHiderClock } from "../run/machine.ts";
import type { StationId } from "../run/state.ts";
import {
  B1,
  C1,
  code,
  eventsOf,
  HOST,
  intent,
  ok,
  pause,
  project,
  resume,
  run,
  type SetupOptions,
  SPEC,
  toSeeking,
} from "../questions/scenario.ts";
import type { T } from "../questions/scenario.ts";
import {
  B1 as CB1,
  card as curseCard,
  deck as curseDeck,
  drawAll as curseDrawAll,
  HOST as CHOST,
  intent as curseIntent,
  ok as curseOk,
  toSeeking as curseToSeeking,
} from "../curses/scenario.ts";
import { timeTrapValue } from "./engine.ts";
import type { PassThroughResult, TimeTrapPort } from "./ports.ts";

const DECK = { tb_2_3_5: 1 };
const S2 = "s2" as StationId;
const S3 = "s3" as StationId;

/** A classifier the test steers. It records what the machine asks. */
function fakePort() {
  const port: TimeTrapPort & {
    result: PassThroughResult;
    calls: { stationId: StationId; since: Temporal.Instant }[];
  } = {
    result: { passed: false, passedAt: null } as PassThroughResult,
    calls: [] as { stationId: StationId; since: Temporal.Instant }[],
    passThrough(request: { stationId: StationId; since: Temporal.Instant }) {
      port.calls.push(request);
      return port.result;
    },
  };
  return port;
}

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

function submit(
  t: T,
  type: Parameters<typeof intent>[0],
  payload: Record<string, unknown>,
  actor: string = HOST,
) {
  return t.sim.submit(intent(type, payload as never), actor as never);
}
const types = (r: ReturnType<typeof submit>) =>
  r.ok ? r.events.map((e) => e.type) : [`rejected: ${r.error.code}`];
const rejection = (r: ReturnType<typeof submit>) =>
  r.ok ? "accepted" : r.error.code;

const traps = (t: T) => run(t.sim).timeTraps;
const clockNow = (t: T) =>
  runHiderClock(t.sim.state, run(t.sim), t.clock.now());
/** What the first trap is worth now, in whole minutes. */
const worth = (t: T, nth = 0) =>
  timeTrapValue(traps(t)[nth]!, clockNow(t)).total("minute");

function place(t: T, defId = "x_time_trap", station = S2) {
  return submit(t, "PlaceTimeTrap", {
    cardId: cardId(t, defId),
    stationId: station,
  });
}

/** The hider is found after `after` more minutes, and the run is scored. */
function foundAndScored(t: T, after: number) {
  t.sim.advance(minutes(after));
  ok(t.sim, intent("ClaimFound"), B1);
  ok(t.sim, intent("ConfirmFound"), HOST);
  ok(t.sim, intent("ScoreRun"), "system");
  // Scoring starts the next run, so the score is on the first.
  return t.sim.state.runs[0]!.scoring.score!;
}
const iso = (d: Temporal.Duration) => d.toString();

describe("time trap placement", () => {
  test("the card leaves the hand and stays in play, and the trap is public", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap", "tb_2_3_5"]);
    const r = place(t);
    expect(types(r)).toEqual([
      "PowerupPlayed",
      "CardsDiscarded",
      "TimeTrapPlaced",
    ]);
    expect(handDefs(t)).toEqual(["tb_2_3_5"]);
    expect(run(t.sim).deck.inPlay.map((c) => c.defId)).toEqual(["x_time_trap"]);
    expect(run(t.sim).deck.discardPile).toHaveLength(0);
    expect(traps(t)).toMatchObject([{
      id: "run-1:trap-1",
      stationId: S2,
      triggeredAt: null,
      valueAtTrigger: null,
    }]);
    expect(iso(traps(t)[0]!.placedAtHiderClock)).toBe("PT0S");

    const seen = project(t.sim, { class: "seeker_side" });
    expect(seen.find((e) => e.type === "PowerupPlayed")!.payload).toMatchObject(
      {
        defId: "x_time_trap",
        isPublic: true,
      },
    );
    const placed = seen.find((e) => e.type === "TimeTrapPlaced")!;
    expect(placed.view).toBe("full");
    expect(placed.payload).toMatchObject({ stationId: S2 });
    // The hand is not: seekers get its size only.
    expect(seen.find((e) => e.type === "CardsDiscarded")!.payload).toEqual({
      handSize: 1,
    });
  });

  test("the growth rule comes from the catalog and the game size", () => {
    const def = cardDef("x_time_trap")!;
    const effect = def.effects.find((e) => e.type === "time_trap")!;
    expect(effect.type).toBe("time_trap");
    for (
      const [size, interval, step] of [
        ["S", 15, 4],
        ["M", 30, 6],
        ["L", 60, 10],
      ] as const
    ) {
      const t = seeking({ size });
      setDeck(t, ["x_time_trap"]);
      place(t);
      expect(traps(t)[0]!.interval.total("minute")).toBe(interval);
      expect(traps(t)[0]!.step.total("minute")).toBe(step);
    }
  });

  test("only an official station, only the hider team, only from the hand", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap", "tb_2_3_5"]);
    const trap = cardId(t, "x_time_trap");
    expect(
      rejection(
        submit(t, "PlaceTimeTrap", { cardId: trap, stationId: "nope" }),
      ),
    )
      .toBe("error.unknown_station");
    expect(rejection(submit(t, "PlaceTimeTrap", { cardId: trap }))).toBe(
      "error.unknown_station",
    );
    expect(
      rejection(
        submit(t, "PlaceTimeTrap", { cardId: trap, stationId: S2 }, B1),
      ),
    ).toBe("error.not_hider_team");
    expect(
      rejection(
        submit(t, "PlaceTimeTrap", {
          cardId: cardId(t, "tb_2_3_5"),
          stationId: S2,
        }),
      ),
    ).toBe("error.wrong_card");
    expect(
      rejection(
        submit(t, "PlaceTimeTrap", { cardId: "nope" as CardId, stationId: S2 }),
      ),
    ).toBe("error.card_not_in_hand");
    // Nothing was written by the refusals.
    expect(handDefs(t)).toEqual(["x_time_trap", "tb_2_3_5"]);
    expect(traps(t)).toHaveLength(0);
  });

  test("the hider's own station is allowed (E-30)", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    expect(types(place(t, "x_time_trap", "s1" as StationId))).toContain(
      "TimeTrapPlaced",
    );
  });

  test("a Duplicate places a copy and the original stays in the hand", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "x_time_trap"]);
    const r = submit(t, "PlayDuplicate", {
      cardId: cardId(t, "duplicate"),
      targetCardId: cardId(t, "x_time_trap"),
      stationId: S3,
    });
    expect(types(r)).toEqual([
      "DuplicatePlayed",
      "CardsDiscarded",
      "TimeTrapPlaced",
    ]);
    expect(handDefs(t)).toEqual(["x_time_trap"]);
    expect(traps(t)).toMatchObject([{ stationId: S3 }]);
    // The copy is public because the trap is.
    expect(
      project(t.sim, { class: "seeker_side" }).find((e) =>
        e.type === "DuplicatePlayed"
      )!.view,
    ).toBe("full");
    // Both can stand: the original goes on another station.
    place(t, "x_time_trap", S2);
    expect(traps(t).map((x) => x.stationId)).toEqual([S3, S2]);
  });

  test("a refused Duplicate of a Time Trap leaves both cards", () => {
    const t = seeking();
    setDeck(t, ["duplicate", "x_time_trap"]);
    const r = submit(t, "PlayDuplicate", {
      cardId: cardId(t, "duplicate"),
      targetCardId: cardId(t, "x_time_trap"),
      stationId: "nope",
    });
    expect(rejection(r)).toBe("error.unknown_station");
    expect(handDefs(t)).toEqual(["duplicate", "x_time_trap"]);
  });
});

describe("time trap growth (01 §3.6)", () => {
  test("starts at zero and grows by a step every interval of the hider clock", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    place(t);
    expect(worth(t)).toBe(0);
    t.sim.advance(minutes(14));
    expect(worth(t)).toBe(0);
    t.sim.advance(minutes(1));
    expect(worth(t)).toBe(4);
    t.sim.advance(minutes(14));
    expect(worth(t)).toBe(4);
    t.sim.advance(minutes(1));
    expect(worth(t)).toBe(8);
    t.sim.advance(minutes(30));
    expect(worth(t)).toBe(16);
  });

  test("counts from the clock at placement, not from the seeking start", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    t.sim.advance(minutes(20));
    place(t);
    expect(iso(traps(t)[0]!.placedAtHiderClock)).toBe("PT20M");
    t.sim.advance(minutes(14));
    expect(worth(t)).toBe(0);
    t.sim.advance(minutes(1));
    expect(worth(t)).toBe(4);
  });

  test("a pause stops the growth", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    place(t);
    t.sim.advance(minutes(10));
    pause(t);
    t.sim.advance(minutes(120));
    resume(t);
    expect(worth(t)).toBe(0);
    t.sim.advance(minutes(5));
    expect(worth(t)).toBe(4);
  });

  test("a Move window stops the growth, and the trap stays on the map", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    place(t);
    t.sim.advance(minutes(10));
    setDeck(t, ["move"]);
    ok(t.sim, intent("PlayMove", { cardId: cardId(t, "move") }), HOST);
    t.sim.advance(minutes(10)); // the S window
    t.sim.advance(minutes(25));
    // 45 minutes on the wall, 35 on the hider clock.
    expect(clockNow(t).total("minute")).toBe(35);
    expect(worth(t)).toBe(8);
    expect(traps(t)).toHaveLength(1);
  });

  test("once triggered the value is frozen", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap"]);
    place(t);
    t.sim.advance(minutes(16));
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), B1);
    t.sim.advance(minutes(60));
    expect(worth(t)).toBe(4);
  });
});

describe("time trap trigger and award (01 §3.6, §8.2, E-59)", () => {
  function placed(t = seeking()) {
    setDeck(t, ["x_time_trap", "tb_2_3_5"]);
    place(t);
    return t;
  }

  test("a classifier hit awards the value at the pass, not at the trigger", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    const placedAt = t.clock.now();
    t.sim.advance(minutes(20));
    // A late track: the seeker passed at +20, the server learns of it at +35.
    port.result = { passed: true, passedAt: placedAt.add({ minutes: 20 }) };
    t.sim.advance(minutes(15));
    const r = t.sim.submit(
      intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }),
      "system",
    );
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      "TimeTrapTriggered",
      "BonusAwarded",
    ]);
    expect(port.calls).toEqual([{ stationId: S2, since: placedAt }]);
    expect(traps(t)[0]).toMatchObject({ triggeredBy: "classifier" });
    expect(iso(traps(t)[0]!.valueAtTrigger!)).toBe("PT4M");
    const [award] = run(t.sim).scoring.awards;
    expect(iso(award!.amount)).toBe("PT4M");
    expect(award!.source).toMatchObject({ kind: "time_trap" });
    const triggered = eventsOf(t.sim, "TimeTrapTriggered")[0]!;
    expect(triggered.payload).toMatchObject({
      by: "classifier",
      override: false,
      stationId: S2,
    });
    // Public, so the seekers see the value too.
    expect(
      project(t.sim, { class: "seeker_side" }).find((e) =>
        e.type === "TimeTrapTriggered"
      )!.view,
    ).toBe("full");
  });

  test("the award reaches the score and counts as an award, not a hand card", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    const start = t.clock.now();
    t.sim.advance(minutes(20));
    port.result = { passed: true, passedAt: start.add({ minutes: 20 }) };
    t.sim.advance(minutes(15));
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), "system");
    const score = foundAndScored(t, 25);
    // H = 60, 2 for the 2/3/5 in hand, 4 for the trap.
    expect(iso(score.hiderClock)).toBe("PT1H");
    expect(iso(score.handFixed)).toBe("PT2M");
    expect(iso(score.awards)).toBe("PT4M");
    expect(iso(score.total)).toBe("PT1H6M");
  });

  test("the system only triggers on a classifier hit", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    t.sim.advance(minutes(20));
    const trigger = intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id });
    expect(code(t.sim, trigger, "system")).toBe("error.time_trap_not_passed");
    // No port at all: same.
    const bare = placed(seeking());
    bare.sim.advance(minutes(20));
    expect(
      code(
        bare.sim,
        intent("TriggerTimeTrap", { trapId: traps(bare)[0]!.id }),
        "system",
      ),
    ).toBe("error.time_trap_not_passed");
    expect(eventsOf(t.sim, "TimeTrapTriggered")).toHaveLength(0);
  });

  test("a pass after the clock stopped does not count", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    t.sim.advance(minutes(20));
    ok(t.sim, intent("ClaimFound"), B1);
    const stopped = run(t.sim).stoppedAt!;
    t.sim.advance(minutes(5));
    port.result = { passed: true, passedAt: stopped.add({ minutes: 1 }) };
    expect(
      code(
        t.sim,
        intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }),
        "system",
      ),
    ).toBe("error.time_trap_not_passed");
    // A late track that shows a pass before the claim still triggers (E-59).
    port.result = { passed: true, passedAt: stopped.subtract({ minutes: 3 }) };
    ok(
      t.sim,
      intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }),
      "system",
    );
    expect(iso(traps(t)[0]!.valueAtTrigger!)).toBe("PT4M");
  });

  test("a claim the classifier backs is valued at the pass and not flagged", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    const start = t.clock.now();
    t.sim.advance(minutes(40));
    port.result = { passed: true, passedAt: start.add({ minutes: 31 }) };
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), HOST);
    expect(eventsOf(t.sim, "TimeTrapTriggered")[0]!.payload).toMatchObject({
      by: HOST,
      override: false,
    });
    expect(iso(traps(t)[0]!.valueAtTrigger!)).toBe("PT8M");
  });

  test("a claim without a pass is an override, valued now and flagged", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    t.sim.advance(minutes(31));
    // Either side may claim: here a seeker.
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), C1);
    expect(eventsOf(t.sim, "TimeTrapTriggered")[0]!.payload).toMatchObject({
      by: C1,
      override: true,
    });
    expect(iso(traps(t)[0]!.valueAtTrigger!)).toBe("PT8M");
    expect(iso(run(t.sim).scoring.awards[0]!.amount)).toBe("PT8M");
  });

  test("a trap that grew nothing awards nothing", () => {
    const t = placed();
    t.sim.advance(minutes(5));
    expect(
      types(
        submit(t, "TriggerTimeTrap", { trapId: traps(t)[0]!.id }, B1),
      ),
    ).toEqual(["TimeTrapTriggered"]);
    expect(run(t.sim).scoring.awards).toHaveLength(0);
  });

  test("each trap triggers once, each trap on its own", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap", "x_time_trap"]);
    place(t, "x_time_trap", S2);
    place(t, "x_time_trap", S3);
    t.sim.advance(minutes(30));
    const [a, b] = traps(t);
    ok(t.sim, intent("TriggerTimeTrap", { trapId: a!.id }), B1);
    expect(
      code(t.sim, intent("TriggerTimeTrap", { trapId: a!.id }), B1),
    ).toBe("error.time_trap_triggered");
    expect(traps(t)[1]!.triggeredAt).toBeNull();
    ok(t.sim, intent("TriggerTimeTrap", { trapId: b!.id }), HOST);
    expect(run(t.sim).scoring.awards.map((x) => iso(x.amount))).toEqual([
      "PT8M",
      "PT8M",
    ]);
  });

  test("who and when", () => {
    const t = placed();
    const id = traps(t)[0]!.id;
    expect(
      code(t.sim, intent("TriggerTimeTrap", { trapId: "nope" as never }), B1),
    )
      .toBe("error.unknown_time_trap");
    expect(code(t.sim, intent("TriggerTimeTrap", { trapId: id }), SPEC)).toBe(
      "error.not_a_player",
    );
    // The run is over and the next one is planning: nothing to trigger.
    foundAndScored(t, 10);
    expect(code(t.sim, intent("TriggerTimeTrap", { trapId: id }), B1)).toBe(
      "error.run_not_in_progress",
    );
  });

  test("a trap nobody triggered is worth nothing at the end", () => {
    const t = placed();
    const score = foundAndScored(t, 60);
    expect(iso(score.awards)).toBe("PT0S");
    expect(iso(score.total)).toBe("PT1H2M");
  });

  test("a trigger in settlement still counts (E-59)", () => {
    const port = fakePort();
    const t = placed(seeking({ timeTraps: port }));
    const start = t.clock.now();
    t.sim.advance(minutes(50));
    ok(t.sim, intent("ClaimFound"), B1);
    ok(t.sim, intent("ConfirmFound"), HOST);
    port.result = { passed: true, passedAt: start.add({ minutes: 32 }) };
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), "system");
    ok(t.sim, intent("ScoreRun"), "system");
    expect(iso(t.sim.state.runs[0]!.scoring.score!.awards)).toBe("PT8M");
  });
});

describe("percentage bonuses (01 §7.1)", () => {
  test("a percent card is that share of the base time, and they add up", () => {
    const t = seeking();
    setDeck(t, ["x_tb_pct_10", "x_tb_pct_5", "tb_6_9_15"]);
    const score = foundAndScored(t, 100);
    // B = 100. 10 + 5 of it, plus a fixed 6.
    expect(iso(score.base)).toBe("PT1H40M");
    expect(iso(score.handPct)).toBe("PT15M");
    expect(iso(score.handFixed)).toBe("PT6M");
    expect(iso(score.total)).toBe("PT2H1M");
  });

  test("the base leaves out the hand bonuses and the awards", () => {
    const t = seeking();
    setDeck(t, ["x_time_trap", "x_tb_pct_10", "x_tb_pct_5", "tb_2_3_5"]);
    t.sim.advance(minutes(40));
    place(t);
    t.sim.advance(minutes(30));
    // Placed at 40 on the hider clock, 30 minutes old: two intervals, 8.
    ok(t.sim, intent("TriggerTimeTrap", { trapId: traps(t)[0]!.id }), B1);
    const score = foundAndScored(t, 30);
    // H = 100. Percent cards use 100, not 100 + 4 + 2. The trap is not scaled.
    expect(iso(score.base)).toBe("PT1H40M");
    expect(iso(score.handPct)).toBe("PT15M");
    expect(iso(score.awards)).toBe("PT8M");
    expect(iso(score.total)).toBe("PT2H5M");
  });

  test("a Duplicate in hand copies the percent card when it is the highest", () => {
    const t = seeking();
    setDeck(t, ["x_tb_pct_10", "duplicate", "tb_4_6_10"]);
    const score = foundAndScored(t, 100);
    // 10 + 4 + a copy of the 10.
    expect(iso(score.duplicate)).toBe("PT10M");
    expect(iso(score.total)).toBe("PT2H4M");
  });

  test("a percent card scales with the game, not with a fixed table", () => {
    const t = seeking({ size: "M" });
    setDeck(t, ["x_tb_pct_5"]);
    const score = foundAndScored(t, 60);
    expect(iso(score.handPct)).toBe("PT3M");
    expect(iso(score.total)).toBe("PT1H3M");
  });
});

describe("Draw 2 Expand 2 and Discard 3 Draw 4", () => {
  test("Draw 2 Expand 2 draws two, keeps both and raises the limit by two", () => {
    const t = seeking();
    setDeck(t, ["x_draw2_expand2", "tb_2_3_5"], ["tb_4_6_10", "tb_6_9_15"]);
    const r = submit(t, "PlayDrawPowerup", {
      cardId: cardId(t, "x_draw2_expand2"),
      discardIds: [],
    });
    expect(types(r)).toContain("HandLimitChanged");
    expect(handDefs(t).sort()).toEqual(["tb_2_3_5", "tb_4_6_10", "tb_6_9_15"]);
    expect(handLimit(run(t.sim).deck)).toBe(8);
    // Silent: the seekers get no play.
    expect(
      project(t.sim, { class: "seeker_side" }).find((e) =>
        e.type === "PowerupPlayed"
      ),
    ).toBeUndefined();
    // The cards in the hand at the end are what scores: 2 + 4 + 6.
    const score = foundAndScored(t, 10);
    expect(iso(score.handFixed)).toBe("PT12M");
    expect(iso(score.total)).toBe("PT22M");
  });

  test("the extra room is real: a seventh card fits only with it", () => {
    const t = seeking();
    const full = ["tb_2_3_5", "tb_2_3_5", "tb_2_3_5", "tb_2_3_5", "tb_2_3_5"];
    setDeck(t, ["x_draw2_expand2", ...full], ["tb_4_6_10", "tb_6_9_15"]);
    submit(t, "PlayDrawPowerup", {
      cardId: cardId(t, "x_draw2_expand2"),
      discardIds: [],
    });
    expect(hand(t)).toHaveLength(7);
    expect(handLimit(run(t.sim).deck)).toBe(8);
  });

  test("Discard 3 Draw 4 discards three others, draws four and keeps all", () => {
    const t = seeking();
    setDeck(t, ["x_discard3_draw4", "tb_2_3_5", "x_nothing", "tb_4_6_10"], [
      "tb_6_9_15",
      "tb_8_12_20",
      "tb_12_18_30",
      "tb_2_3_5",
    ]);
    const card = cardId(t, "x_discard3_draw4");
    // Exactly three others.
    expect(
      rejection(submit(t, "PlayDrawPowerup", { cardId: card, discardIds: [] })),
    ).toBe("error.discard_count");
    const r = submit(t, "PlayDrawPowerup", {
      cardId: card,
      discardIds: [
        cardId(t, "tb_2_3_5"),
        cardId(t, "x_nothing"),
        cardId(t, "tb_4_6_10"),
      ],
    });
    expect(r.ok).toBe(true);
    expect(handDefs(t).sort()).toEqual([
      "tb_12_18_30",
      "tb_2_3_5",
      "tb_6_9_15",
      "tb_8_12_20",
    ]);
    expect(run(t.sim).deck.discardPile).toHaveLength(4);
    // Only the hand at the end scores: 6 + 8 + 12 + 2.
    const score = foundAndScored(t, 10);
    expect(iso(score.handFixed)).toBe("PT28M");
    expect(iso(score.total)).toBe("PT38M");
  });

  test("it needs three other cards", () => {
    const t = seeking();
    setDeck(t, ["x_discard3_draw4", "tb_2_3_5", "tb_4_6_10"], ["tb_6_9_15"]);
    expect(
      rejection(
        submit(t, "PlayDrawPowerup", {
          cardId: cardId(t, "x_discard3_draw4"),
          discardIds: [cardId(t, "tb_2_3_5"), cardId(t, "tb_4_6_10")],
        }),
      ),
    ).toBe("error.discard_count");
    expect(hand(t)).toHaveLength(3);
  });
});

describe("Nothing", () => {
  test("cannot be played, and is worth nothing at the end", () => {
    const t = seeking();
    setDeck(t, ["x_nothing", "tb_4_6_10"]);
    const nothing = cardId(t, "x_nothing");
    expect(
      rejection(
        submit(t, "PlayDrawPowerup", { cardId: nothing, discardIds: [] }),
      ),
    ).toBe("error.wrong_card");
    expect(rejection(submit(t, "PlayMove", { cardId: nothing }))).toBe(
      "error.wrong_card",
    );
    expect(
      rejection(submit(t, "PlaceTimeTrap", { cardId: nothing, stationId: S2 })),
    ).toBe("error.wrong_card");
    expect(cardDef("x_nothing")!.play).toEqual({ kind: "never" });
    const score = foundAndScored(t, 10);
    expect(iso(score.handFixed)).toBe("PT4M");
    expect(iso(score.total)).toBe("PT14M");
  });

  test("can be discarded voluntarily, and as a card of Discard X Draw Y", () => {
    const t = seeking();
    setDeck(t, ["discard1_draw2", "x_nothing"], ["tb_4_6_10", "tb_6_9_15"]);
    ok(
      t.sim,
      intent("DiscardCards", { cardIds: [cardId(t, "x_nothing")] }),
      HOST,
    );
    expect(handDefs(t)).toEqual(["discard1_draw2"]);

    const u = seeking();
    setDeck(u, ["discard1_draw2", "x_nothing"], ["tb_4_6_10", "tb_6_9_15"]);
    ok(
      u.sim,
      intent("PlayDrawPowerup", {
        cardId: cardId(u, "discard1_draw2"),
        discardIds: [cardId(u, "x_nothing")],
      }),
      HOST,
    );
    expect(handDefs(u).sort()).toEqual(["tb_4_6_10", "tb_6_9_15"]);
  });
});

describe("Discard Me", () => {
  test("cannot be played, and an unused one is worth nothing", () => {
    const t = seeking();
    setDeck(t, ["x_discard_me", "tb_4_6_10"]);
    const me = cardId(t, "x_discard_me");
    expect(
      rejection(submit(t, "PlayDrawPowerup", { cardId: me, discardIds: [] })),
    ).toBe("error.wrong_card");
    expect(cardDef("x_discard_me")!.play).toEqual({ kind: "payment_only" });
    const score = foundAndScored(t, 10);
    expect(iso(score.handFixed)).toBe("PT4M");
    expect(iso(score.total)).toBe("PT14M");
  });

  test("it pays the whole cost of Open Mind and keeps the rest of the hand for the score", () => {
    const deckCounts = { x_curse_open_mind: 1, tb_4_6_10: 2, x_discard_me: 1 };
    const withMe = curseToSeeking(deckCounts);
    curseDrawAll(withMe);
    curseOk(
      withMe,
      curseIntent("CastCurse", {
        cardId: curseCard(withMe, "x_curse_open_mind"),
        discard: { discardMe: curseCard(withMe, "x_discard_me") },
      } as never),
      CHOST,
    );
    expect(
      curseDeck(withMe).hand.map((c) => c.defId),
    ).toEqual(["tb_4_6_10", "tb_4_6_10"]);

    // Without it the whole hand goes.
    const without = curseToSeeking({
      x_curse_open_mind: 1,
      tb_4_6_10: 2,
    });
    curseDrawAll(without);
    curseOk(
      without,
      curseIntent("CastCurse", {
        cardId: curseCard(without, "x_curse_open_mind"),
      } as never),
      CHOST,
    );
    expect(curseDeck(without).hand).toHaveLength(0);

    const scored = (t: typeof withMe) => {
      t.sim.advance(minutes(10));
      curseOk(t, curseIntent("ClaimFound"), CB1);
      curseOk(t, curseIntent("ConfirmFound"), CHOST);
      curseOk(t, curseIntent("ScoreRun"), "system");
      return t.sim.state.runs[0]!.scoring.score!;
    };
    const [a, b] = [scored(withMe), scored(without)];
    expect(iso(a.handFixed)).toBe("PT8M");
    expect(iso(a.total)).toBe("PT18M");
    expect(iso(b.handFixed)).toBe("PT0S");
    expect(iso(b.total)).toBe("PT10M");
  });
});
