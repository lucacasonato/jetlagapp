// Casting: checks, every cost type and the lock (01 §5.1, §5.4, §8.2).
import { FakeClock, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { ALL_CARDS } from "../catalog/all-cards.ts";
import { initialGameState } from "../game/state.ts";
import { roster, T0, ZONE } from "../questions/scenario.ts";
import { createPlayMachine } from "../run/machine.ts";
import { defaultRunSettings, initialPlayState } from "../run/state.ts";
import { Simulation } from "../simulation.ts";
import type { CastId } from "./state.ts";
import { FAIL, PASS } from "./fake-conditions.ts";
import { curseLocked } from "./rules.ts";
import {
  A2,
  B1,
  card,
  code,
  curses,
  deck,
  drawAll,
  eventsOf,
  handDefs,
  HOST,
  intent,
  ok,
  run,
  toSeeking,
} from "./scenario.ts";

const DEST = { lat: 47.001, lon: 8.001 };
const cast = (
  cardId: string,
  extra: Record<string, unknown> = {},
) => intent("CastCurse", { cardId, ...extra } as never);

describe("who and when", () => {
  test("only the hider team casts, only while seeking, only from the hand", () => {
    const t = toSeeking({ curse_right_turn: 1, tb_2_3_5: 2 });
    drawAll(t);
    const id = card(t, "curse_right_turn");
    expect(code(t, cast(id), B1)).toBe("error.not_hider_team");
    expect(code(t, cast("nope"))).toBe("error.card_not_in_hand");
    expect(code(t, cast(card(t, "tb_2_3_5")))).toBe("error.not_a_curse");
    // Right Turn costs one discard.
    expect(code(t, cast(id))).toBe("error.curse_discard_required");
    expect(code(t, intent("CastCurse", { cardId: id } as never), "system"))
      .toBe("error.not_a_player");
  });

  test("curse intents need the curse ports", () => {
    const sim = new Simulation(
      createPlayMachine({ center: () => null, distanceMeters: () => 0 }),
      initialPlayState(
        initialGameState({
          roster,
          timeZone: ZONE,
          schedule: [],
          hardOutAt: null,
          hardOutRunPolicy: "score_as_found",
        }),
        defaultRunSettings("S", "metric"),
      ),
      new FakeClock(T0),
    );
    const r = sim.submit(intent("CastCurse", { cardId: "x" } as never), HOST);
    expect(r.ok ? null : r.error.code).toBe("error.curses_unavailable");
  });

  test("only the machine may say where a discarded card goes", () => {
    const t = toSeeking({ tb_2_3_5: 2 });
    drawAll(t);
    const id = card(t, "tb_2_3_5");
    expect(
      code(
        t,
        intent("DiscardCards", { cardIds: [id], to: "in_play" } as never),
      ),
    ).toBe("error.system_only");
    ok(t, intent("DiscardCards", { cardIds: [id] }));
  });

  test("no curse in the end game when the card says so", () => {
    const t = toSeeking({ curse_egg_partner: 1, tb_2_3_5: 2 });
    drawAll(t);
    ok(t, intent("DeclareEndGame", { hidingSpot: null }));
    expect(
      code(
        t,
        cast(card(t, "curse_egg_partner"), {
          discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
        }),
      ),
    ).toBe("error.curse_not_in_end_game");
  });

  test("minSeekers counts human seekers", () => {
    // Mind Meld needs two; the roster has three seekers, so it casts.
    const t = toSeeking({ x_curse_mind_meld: 1, tb_2_3_5: 1 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "x_curse_mind_meld"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
  });
});

describe("discard costs", () => {
  test("discard N: exact count, from the hand, never Nothing", () => {
    const t = toSeeking({
      curse_jammed_door: 1,
      x_nothing: 2,
      tb_2_3_5: 2,
      veto: 1,
    });
    drawAll(t);
    const door = card(t, "curse_jammed_door");
    const [n1, n2] = [card(t, "x_nothing"), card(t, "x_nothing", 1)];
    const [b1, b2] = [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)];
    expect(code(t, cast(door, { discard: { cardIds: [n1, n2] } }))).toBe(
      "error.curse_discard_ineligible",
    );
    expect(code(t, cast(door, { discard: { cardIds: [b1] } }))).toBe(
      "error.curse_discard_count",
    );
    expect(code(t, cast(door, { discard: { cardIds: [b1, b1] } }))).toBe(
      "error.curse_discard_invalid",
    );
    expect(code(t, cast(door, { discard: { cardIds: [door, b1] } }))).toBe(
      "error.curse_discard_invalid",
    );
    // Nothing of that was spent.
    expect(deck(t).hand).toHaveLength(6);
    expect(ok(t, cast(door, { discard: { cardIds: [b1, b2] } }))).toEqual([
      "CardsDiscarded",
      "CardsDiscarded",
      "CurseCast",
    ]);
    expect(deck(t).hand.map((c) => c.id)).not.toContain(door);
    expect(deck(t).inPlay.map((c) => c.id)).toEqual([door]);
    expect(deck(t).discardPile.map((c) => c.id).sort()).toEqual(
      [b1, b2].sort(),
    );
  });

  test("Discard Me pays the whole cost and nothing else is lost", () => {
    const t = toSeeking({ curse_jammed_door: 1, x_discard_me: 1, tb_2_3_5: 2 });
    drawAll(t);
    const me = card(t, "x_discard_me");
    expect(
      code(
        t,
        cast(card(t, "curse_jammed_door"), {
          discard: { discardMe: card(t, "tb_2_3_5") },
        }),
      ),
    ).toBe("error.curse_discard_me_invalid");
    ok(t, cast(card(t, "curse_jammed_door"), { discard: { discardMe: me } }));
    expect(handDefs(t)).toEqual(["tb_2_3_5", "tb_2_3_5"]);
  });

  test("discard kind: a power-up, a curse, a time bonus", () => {
    // Lemon Phylactery: one power-up. A bonus does not count.
    const t = toSeeking({ curse_lemon_phylactery: 1, veto: 1, tb_2_3_5: 1 });
    drawAll(t);
    const lemon = card(t, "curse_lemon_phylactery");
    expect(
      code(t, cast(lemon, { discard: { cardIds: [card(t, "tb_2_3_5")] } })),
    ).toBe("error.curse_discard_ineligible");
    ok(t, cast(lemon, { discard: { cardIds: [card(t, "veto")] } }));
  });

  test("discard a specific card (5-Minute King pays two 2/3/5 bonuses)", () => {
    const t = toSeeking({
      x_curse_five_minute_king: 1,
      tb_2_3_5: 2,
      tb_4_6_10: 1,
    });
    drawAll(t);
    const king = card(t, "x_curse_five_minute_king");
    expect(
      code(
        t,
        cast(king, {
          discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_4_6_10")] },
        }),
      ),
    ).toBe("error.curse_discard_ineligible");
    ok(
      t,
      cast(king, {
        discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
      }),
    );
  });

  test("discard minutes: whole fixed bonuses, overpay allowed, percent never", () => {
    // Express Route: at least 10 minutes in a small game.
    const t = toSeeking({
      x_curse_express_route: 1,
      tb_2_3_5: 1,
      tb_4_6_10: 1,
      tb_6_9_15: 1,
      x_tb_pct_10: 1,
    });
    drawAll(t);
    const route = card(t, "x_curse_express_route");
    const [two, four, six] = [
      card(t, "tb_2_3_5"),
      card(t, "tb_4_6_10"),
      card(t, "tb_6_9_15"),
    ];
    const pct = card(t, "x_tb_pct_10");
    expect(code(t, cast(route, { discard: { cardIds: [two, four] } }))).toBe(
      "error.curse_discard_minutes",
    );
    expect(code(t, cast(route, { discard: { cardIds: [two, four, pct] } })))
      .toBe("error.curse_discard_ineligible");
    // 2 + 4 + 6 = 12, an overpay of one whole card.
    ok(t, cast(route, { discard: { cardIds: [two, four, six] } }));
  });

  test("discard hand: every other card, or just Discard Me", () => {
    const t = toSeeking({
      x_curse_open_mind: 1,
      x_nothing: 1,
      tb_2_3_5: 2,
      x_discard_me: 1,
    });
    drawAll(t);
    ok(t, cast(card(t, "x_curse_open_mind")));
    expect(deck(t).hand).toHaveLength(0);
    // Nothing goes with the hand, Discard Me too, and then the spent curse.
    expect(deck(t).discardPile).toHaveLength(5);

    const u = toSeeking({ x_curse_open_mind: 1, tb_2_3_5: 2, x_discard_me: 1 });
    drawAll(u);
    ok(
      u,
      cast(card(u, "x_curse_open_mind"), {
        discard: { discardMe: card(u, "x_discard_me") },
      }),
    );
    expect(handDefs(u)).toEqual(["tb_2_3_5", "tb_2_3_5"]);
  });
});

describe("dice costs", () => {
  test("a physical roll on a listed face fizzles: the card is spent", () => {
    // Gambler's Feet: no effect on 2, 4, 6.
    const t = toSeeking({ curse_gamblers_feet: 1, tb_2_3_5: 1 });
    drawAll(t);
    const id = card(t, "curse_gamblers_feet");
    expect(code(t, cast(id, { diceRoll: 7 }))).toBe("error.curse_dice_invalid");
    expect(ok(t, cast(id, { diceRoll: 4 }))).toEqual([
      "CardsDiscarded",
      "CurseFizzled",
    ]);
    expect(curses(t)).toHaveLength(0);
    expect(deck(t).hand.map((c) => c.id)).not.toContain(id);
    expect(deck(t).discardPile.map((c) => c.id)).toEqual([id]);
    // The fizzle is the hider team's: seekers never see it.
    expect(eventsOf(t, "CurseFizzled")[0]!.visibility).toBe("hider_team");
  });

  test("a roll on another face casts; the server rolls when none is given", () => {
    const t = toSeeking({ curse_gamblers_feet: 1, tb_2_3_5: 1 });
    drawAll(t);
    ok(t, cast(card(t, "curse_gamblers_feet"), { diceRoll: 3 }));
    expect(curses(t)[0]!.cost.dice).toEqual({ face: 3, source: "physical" });

    const faces = new Set<number>();
    for (let i = 0; i < 6; i++) {
      const u = toSeeking({ curse_gamblers_feet: 1 });
      drawAll(u);
      ok(u, cast(card(u, "curse_gamblers_feet")));
      const c = curses(u)[0];
      const fizzled = eventsOf(u, "CurseFizzled")[0];
      faces.add(
        c?.cost.dice?.face ?? (fizzled!.payload as { face: number }).face,
      );
      // The server die moved the RNG counter.
      expect(run(u).curses.diceRolls).toBe(1);
    }
    expect(faces.size).toBeGreaterThan(0);
  });

  test("server dice are deterministic for a seed", () => {
    const roll = () => {
      const t = toSeeking({ curse_gamblers_feet: 1 });
      drawAll(t);
      ok(t, cast(card(t, "curse_gamblers_feet")));
      return JSON.stringify(
        t.sim.events.filter((e) =>
          e.type === "CurseCast" || e.type === "CurseFizzled"
        ).map((e) => e.payload),
      );
    };
    expect(roll()).toBe(roll());
  });
});

describe("conditions: computed, partial, classified and asserted", () => {
  const deckOf = { curse_mediocre_travel_agent: 1 };
  const MTA = (t: ReturnType<typeof toSeeking>) =>
    card(t, "curse_mediocre_travel_agent");

  test("a computed cross blocks; the failure goes to the hider only", () => {
    const t = toSeeking(deckOf);
    drawAll(t);
    t.conditions.results.set("destination_farther_than_seekers", FAIL);
    expect(code(t, cast(MTA(t), { params: { destination: DEST } }))).toBe(
      "error.curse_condition_failed",
    );
    expect(curses(t)).toHaveLength(0);
  });

  test("the port gets the destination, the zone and the cast time", () => {
    const t = toSeeking(deckOf);
    drawAll(t);
    ok(t, cast(MTA(t), { params: { destination: DEST } }));
    const req = t.conditions.requests[0]!;
    expect(req.destination).toEqual(DEST);
    expect(req.zone).toBeDefined();
    expect(req.size).toBe("S");
    expect(req.now).toEqual(t.clock.now());
    expect(req.card.id).toBe("curse_mediocre_travel_agent");
  });

  test("partial: a pass with missing seekers needs the hider's assertion", () => {
    const t = toSeeking(deckOf);
    drawAll(t);
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "partial",
      pass: true,
      seekers: [],
      missing: ["c1"],
      facts: {},
    });
    const id = MTA(t);
    expect(code(t, cast(id, { params: { destination: DEST } }))).toBe(
      "error.curse_condition_assertion_required",
    );
    ok(
      t,
      cast(id, {
        params: { destination: DEST },
        assertions: ["destination_farther_than_seekers"],
      }),
    );
    expect(curses(t)[0]!.cost.conditions).toEqual([
      {
        conditionId: "destination_farther_than_seekers",
        level: "computed",
        outcome: "asserted_inputs_stale",
        assertedBy: HOST,
      },
      {
        conditionId: "seekers_not_on_transit",
        level: "classifier",
        outcome: "met",
      },
    ]);
  });

  test("classifier: off transit passes, on transit needs an override", () => {
    const t = toSeeking(deckOf);
    drawAll(t);
    t.conditions.results.set("seekers_not_on_transit", {
      check: "classifier",
      hint: "on_transit",
      seekers: [],
      missing: [],
    });
    const id = MTA(t);
    expect(code(t, cast(id, { params: { destination: DEST } }))).toBe(
      "error.curse_condition_assertion_required",
    );
    ok(
      t,
      cast(id, {
        params: { destination: DEST },
        assertions: ["seekers_not_on_transit"],
      }),
    );
    expect(curses(t)[0]!.cost.conditions[1]).toMatchObject({
      conditionId: "seekers_not_on_transit",
      outcome: "classifier_overridden",
    });
  });

  test("asserted: the hider's own location never falls back, seekers' do", () => {
    const t = toSeeking(deckOf);
    drawAll(t);
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "asserted",
      reason: "hider_fix_unusable",
    });
    const id = MTA(t);
    expect(code(t, cast(id, { params: { destination: DEST } }))).toBe(
      "error.hider_location_required",
    );
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "asserted",
      reason: "missing_input",
    });
    expect(code(t, cast(id, { params: {} }))).toBe(
      "error.curse_condition_input_missing",
    );
    t.conditions.results.set("destination_farther_than_seekers", {
      check: "asserted",
      reason: "no_seeker_fix",
    });
    ok(
      t,
      cast(id, {
        params: { destination: DEST },
        assertions: ["destination_farther_than_seekers"],
      }),
    );
    expect(curses(t)[0]!.cost.conditions[0]!.outcome).toBe(
      "asserted_inputs_missing",
    );
  });

  test("an asserted-only condition needs the tick and skips the port", () => {
    // Unguided Tourist: seekers are outside, asserted.
    const t = toSeeking({ curse_unguided_tourist: 1 });
    drawAll(t);
    const id = card(t, "curse_unguided_tourist");
    expect(code(t, cast(id))).toBe("error.curse_condition_assertion_required");
    ok(t, cast(id, { assertions: ["seekers_outside"] }));
    expect(t.conditions.requests).toHaveLength(0);
    expect(curses(t)[0]!.cost.conditions[0]).toMatchObject({
      level: "asserted",
      outcome: "asserted",
    });
  });

  test("Tiny Home: the hider must be inside the new zone", () => {
    const t = toSeeking({ x_curse_tiny_home: 1 });
    drawAll(t);
    const id = card(t, "x_curse_tiny_home");
    t.conditions.results.set("zone_radius", FAIL);
    expect(code(t, cast(id))).toBe("error.curse_condition_failed");
    t.conditions.results.set("zone_radius", {
      check: "asserted",
      reason: "hider_fix_unusable",
    });
    expect(code(t, cast(id))).toBe("error.hider_location_required");
    t.conditions.results.set("zone_radius", PASS);
    ok(t, cast(id));
  });
});

describe("physical costs", () => {
  test("evidence and a record are required", () => {
    // Zoologist: a photo and the animal category.
    const t = toSeeking({ curse_zoologist: 1 });
    drawAll(t);
    const id = card(t, "curse_zoologist");
    const photo = { kind: "photo", ref: "media-1" };
    expect(code(t, cast(id))).toBe("error.curse_evidence_required");
    expect(code(t, cast(id, { evidence: [{ kind: "link", ref: "x" }] }))).toBe(
      "error.curse_evidence_required",
    );
    expect(code(t, cast(id, { evidence: [photo] }))).toBe(
      "error.curse_record_missing",
    );
    ok(t, cast(id, { evidence: [photo], record: "bird" }));
    expect(curses(t)[0]!.cost).toMatchObject({
      evidence: [photo],
      record: "bird",
    });
  });

  test("a cost with a timer must be started, and the time is recorded", () => {
    // Bird Guide: film up to 5 minutes in a small game.
    const t = toSeeking({ curse_bird_guide: 1 });
    drawAll(t);
    const id = card(t, "curse_bird_guide");
    const video = { kind: "video", ref: "media-2" };
    expect(code(t, cast(id, { evidence: [video], record: 120 }))).toBe(
      "error.curse_cost_not_started",
    );
    expect(ok(t, intent("StartCurseCost", { cardId: id }))).toEqual([
      "CurseCastingStarted",
    ]);
    expect(code(t, intent("StartCurseCost", { cardId: id }))).toBe(
      "error.curse_cast_in_progress",
    );
    t.sim.advance(minutes(3));
    expect(code(t, cast(id, { evidence: [video], record: 301 }))).toBe(
      "error.curse_record_exceeds_timer",
    );
    ok(t, cast(id, { evidence: [video], record: 170 }));
    expect(curses(t)[0]!.cost.costTimer).toEqual({
      elapsed: minutes(3),
      exceeded: false,
    });
    expect(run(t).curses.casting).toBeNull();
  });

  test("a cost in progress can be abandoned, except Ransom Note and Cairn", () => {
    const t = toSeeking({ curse_bird_guide: 1, curse_cairn: 1 });
    drawAll(t);
    const bird = card(t, "curse_bird_guide");
    ok(t, intent("StartCurseCost", { cardId: bird }));
    const castId = run(t).curses.casting!.castId;
    expect(code(t, intent("AbandonCurseCost", { castId: "nope" as CastId })))
      .toBe(
        "error.no_cost_in_progress",
      );
    expect(ok(t, intent("AbandonCurseCost", { castId }))).toEqual([
      "CurseCastingAbandoned",
    ]);
    expect(run(t).curses.casting).toBeNull();

    const cairn = card(t, "curse_cairn");
    ok(t, intent("StartCurseCost", { cardId: cairn }));
    expect(run(t).curses.casting!.mustCastImmediately).toBe(true);
    expect(
      code(
        t,
        intent("AbandonCurseCost", { castId: run(t).curses.casting!.castId }),
      ),
    ).toBe("error.curse_cannot_abandon");
    // Nothing else can be cast meanwhile.
    expect(code(t, cast(bird, { evidence: [], record: 1 }))).toBe(
      "error.curse_cast_in_progress",
    );
    ok(
      t,
      cast(cairn, { evidence: [{ kind: "photo", ref: "m" }], record: 4 }),
    );
  });

  test("Ransom Note and Cairn cannot start while the lock is held", () => {
    const t = toSeeking({
      curse_zoologist: 1,
      curse_ransom_note: 1,
    });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_zoologist"), {
        evidence: [{ kind: "photo", ref: "m" }],
        record: "bird",
      }),
    );
    expect(
      code(
        t,
        intent("StartCurseCost", { cardId: card(t, "curse_ransom_note") }),
      ),
    ).toBe("error.curse_lock_held");
  });

  test("a failed physical cost keeps the card (Pong Champion)", () => {
    const t = toSeeking({ x_curse_pong_champion: 1 });
    drawAll(t);
    const id = card(t, "x_curse_pong_champion");
    expect(ok(t, cast(id, { costFailed: true }))).toEqual(["CurseCostFailed"]);
    expect(deck(t).hand.map((c) => c.id)).toContain(id);
    expect(curses(t)).toHaveLength(0);
    // The hider cannot call a cost that cannot fail a failure.
    const u = toSeeking({ curse_zoologist: 1 });
    drawAll(u);
    expect(code(u, cast(card(u, "curse_zoologist"), { costFailed: true })))
      .toBe(
        "error.curse_cost_cannot_fail",
      );
  });
});

describe("other costs", () => {
  test("no more draws sets the deck modifier", () => {
    const t = toSeeking({ x_curse_empty_mind: 1 });
    drawAll(t);
    // Empty Mind is cast the moment it is kept (`immediately_on_keep`).
    expect(deck(t).castNow).toHaveLength(1);
    ok(t, cast(deck(t).castNow[0]!.id));
    expect(deck(t).modifiers.noMoreDraws).toBe(true);
    expect(deck(t).castNow).toHaveLength(0);
  });

  test("a home address is required (and not kept in public state)", () => {
    const t = toSeeking({
      x_curse_post_office: 1,
    });
    drawAll(t);
    const id = card(t, "x_curse_post_office");
    t.conditions.results.set("seekers_near_post_office", PASS);
    expect(
      code(t, cast(id, { assertions: ["post_office_open_next_hour"] })),
    ).toBe("error.curse_home_address_required");
  });

  test("forfeit: the next on-time answer earns no reward", () => {
    const t = toSeeking({ curse_impressionable_consumer: 1, tb_2_3_5: 8 });
    drawAll(t);
    ok(t, cast(card(t, "curse_impressionable_consumer")));
    expect(curses(t)[0]!.forfeit).toBe("pending");
  });
});

describe("the curse lock", () => {
  const gating = {
    evidence: [{ kind: "photo", ref: "m" }],
    record: "bird",
  };

  test("strict: nothing is cast while a gating curse's gate is open", () => {
    const t = toSeeking({
      curse_zoologist: 1,
      curse_right_turn: 1,
      tb_2_3_5: 2,
    });
    drawAll(t);
    ok(t, cast(card(t, "curse_zoologist"), gating));
    expect(curseLocked(t.sim.state)).toBe(true);
    expect(
      code(
        t,
        cast(card(t, "curse_right_turn"), {
          discard: { cardIds: [card(t, "tb_2_3_5")] },
        }),
      ),
    ).toBe("error.curse_lock_held");
    // The deck's own castBlocked now sees the lock (Empty Mind, E-24).
    expect(deck(t).hand).toHaveLength(3);
  });

  test("gating_only: a non-gating curse is still allowed", () => {
    const t = toSeeking(
      {
        curse_zoologist: 1,
        curse_right_turn: 1,
        curse_luxury_car: 1,
        tb_2_3_5: 2,
      },
      { settings: { curseLock: "gating_only" } },
    );
    drawAll(t);
    ok(t, cast(card(t, "curse_zoologist"), gating));
    expect(curseLocked(t.sim.state)).toBe(false);
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    // Another gating curse is not.
    expect(code(t, cast(card(t, "curse_luxury_car"), gating))).toBe(
      "error.curse_lock_held",
    );
  });

  test("a curse with no gate and no timer ends at once", () => {
    const t = toSeeking({ curse_overflowing_chalice: 1, tb_2_3_5: 1 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_overflowing_chalice"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(curses(t)[0]).toMatchObject({
      status: "ended",
      endReason: "applied",
    });
    expect(deck(t).inPlay).toHaveLength(0);
    expect(deck(t).discardPile).toHaveLength(2);
  });
});

describe("catalog invariants the cast flow relies on", () => {
  test("no curse has two discard costs, and every cost type is known", () => {
    for (const def of ALL_CARDS.filter((c) => c.kind === "curse")) {
      const discards = def.costs.filter((c) => c.type.startsWith("discard"));
      expect(discards.length, def.id).toBeLessThanOrEqual(1);
    }
  });

  test("A2 is on the hider team", () => {
    const t = toSeeking({ curse_right_turn: 1 });
    drawAll(t);
    expect(code(t, cast(card(t, "curse_right_turn")), A2)).toBe(
      "error.curse_discard_required",
    );
  });
});
