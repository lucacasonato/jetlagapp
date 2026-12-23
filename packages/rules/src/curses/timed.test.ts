// Timed curses (Right Turn, Gambler's Feet) and the penalty watches of the
// gating curses (Egg Partner, Lemon Phylactery, Water Weight)
// on the framework of RULES-09 (01 §3.5, §5.5).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { cardDef } from "../catalog/all-cards.ts";
import { forSize, type Size, SIZES } from "../units.ts";
import { outageGraceIntent } from "../run/state.ts";
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";
import { FAIL } from "./fake-conditions.ts";
import {
  B1,
  B2,
  card,
  code,
  curses,
  deck,
  drawAll,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "./scenario.ts";

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

const askOk = (t: T, catalogId = "radar.r1") => {
  const r = t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1 as never,
  );
  if (!r.ok) throw new Error(`ask rejected: ${r.error.code}`);
};

const instance = (t: T, n = 0) => curses(t)[n]!;
const minutesOf = (d: Temporal.Duration) => d.total("minute");

/** The catalog's timed restriction of a card. */
function timedOf(defId: string) {
  const e = cardDef(defId)!.effects[0]!;
  if (e.type !== "timed_restriction") throw new Error(defId);
  return e;
}

const pause = (t: T) =>
  ok(
    t,
    { type: "Pause", payload: { reason: "safety" }, intentId: "pause" },
    B1,
  );
const resume = (t: T) => {
  ok(t, intent("ApproveResume"), B1);
  ok(t, intent("ApproveResume"), HOST);
};

describe("Curse of the Right Turn", () => {
  const rightTurn = (size: Size = "S") => {
    const t = toSeeking({ curse_right_turn: 1, tb_2_3_5: 3 }, { size });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    return t;
  };

  test("the duration is the catalog's, by game size", () => {
    for (const size of SIZES) {
      const t = rightTurn(size);
      const want = forSize(
        timedOf("curse_right_turn").duration as never,
        size,
      );
      expect(instance(t).timed!.timer.duration, size).toEqual(want);
    }
  });

  test("it costs one card, blocks nothing, and does not hold the lock", () => {
    const t = rightTurn();
    expect(instance(t)).toMatchObject({
      status: "active",
      gate: null,
      constraint: null,
      persistent: false,
      timed: { ruleId: "right_turn_only", expired: false },
    });
    askOk(t);
    expect(deck(t).discardPile).toHaveLength(1);
  });

  test("it ends at the game-clock expiry, not before", () => {
    const t = rightTurn();
    const d = minutesOf(instance(t).timed!.timer.duration);
    t.sim.advance(minutes(d - 1));
    expect(instance(t).status).toBe("active");
    t.sim.advance(minutes(1));
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "expired",
    });
    expect(deck(t).inPlay).toHaveLength(0);
  });

  test("a pause stops it; time spent paused does not count", () => {
    const t = rightTurn();
    const d = minutesOf(instance(t).timed!.timer.duration);
    t.sim.advance(minutes(5));
    pause(t);
    t.sim.advance(minutes(90));
    resume(t);
    t.sim.advance(minutes(d - 6));
    expect(instance(t).status).toBe("active");
    t.sim.advance(minutes(1));
    expect(instance(t).status).toBe("ended");
  });

  test("an outage does not extend it (a real-world timer)", () => {
    const t = rightTurn();
    const castAt = instance(t).castAt;
    const d = instance(t).timed!.timer.duration;
    t.clock.set(castAt.add(minutes(10)));
    const events = ok(
      t,
      outageGraceIntent({
        from: castAt.add(minutes(2)),
        to: t.clock.now(),
      }),
      "system",
    );
    expect(events).not.toContain("CurseClaimDeadlineExtended");
    t.sim.advanceTo(castAt.add(d));
    expect(instance(t).status).toBe("ended");
  });

  test("a second Right Turn runs next to the first, each on its own timer", () => {
    const t = toSeeking({ curse_right_turn: 2, tb_2_3_5: 4 });
    drawAll(t);
    for (let n = 0; n < 2; n++) {
      ok(
        t,
        cast(card(t, "curse_right_turn"), {
          discard: { cardIds: [card(t, "tb_2_3_5")] },
        }),
      );
      t.sim.advance(minutes(5));
    }
    expect(curses(t).map((c) => c.status)).toEqual(["active", "active"]);
    t.sim.advance(minutes(
      minutesOf(instance(t).timed!.timer.duration) - 10,
    ));
    expect(curses(t).map((c) => c.status)).toEqual(["ended", "active"]);
  });
});

describe("Curse of the Gambler's Feet", () => {
  const feet = () => {
    const t = toSeeking({ curse_gamblers_feet: 1, tb_2_3_5: 1 });
    drawAll(t);
    return t;
  };
  const noEffect = () => {
    const c = cardDef("curse_gamblers_feet")!.costs[0]!;
    if (c.type !== "dice") throw new Error("catalog");
    return c.noEffectOn;
  };

  test("a physical roll on the catalog's faces fizzles the card, the others cast", () => {
    for (let face = 1; face <= 6; face++) {
      const t = feet();
      const events = ok(
        t,
        cast(card(t, "curse_gamblers_feet"), { diceRoll: face }),
      );
      if (noEffect().includes(face)) {
        expect(events, `face ${face}`).toEqual([
          "CardsDiscarded",
          "CurseFizzled",
        ]);
        expect(curses(t), `face ${face}`).toHaveLength(0);
        // The card is spent whatever the roll.
        expect(deck(t).discardPile.map((c) => c.defId)).toContain(
          "curse_gamblers_feet",
        );
      } else {
        expect(events, `face ${face}`).toEqual(["CardsDiscarded", "CurseCast"]);
        expect(instance(t)).toMatchObject({
          status: "active",
          timed: { ruleId: "gamblers_feet_roll_steps" },
          cost: { dice: { face, source: "physical" } },
        });
      }
    }
  });

  test("the server rolls without a physical roll and records the die", () => {
    const t = feet();
    const before = run(t).curses.diceRolls;
    ok(t, cast(card(t, "curse_gamblers_feet")));
    expect(run(t).curses.diceRolls).toBe(before + 1);
    const face =
      (eventsOf(t, "CurseCast")[0] ?? eventsOf(t, "CurseFizzled")[0])!
        .payload as { cost?: { dice: { face: number } }; face?: number };
    const rolled = face.cost?.dice.face ?? face.face!;
    expect(eventsOf(t, "CurseFizzled").length === 1).toBe(
      noEffect().includes(rolled),
    );
  });

  test("a bad roll is refused and nothing is spent", () => {
    const t = feet();
    for (const face of [0, 7, 2.5]) {
      expect(code(t, cast(card(t, "curse_gamblers_feet"), { diceRoll: face })))
        .toBe("error.curse_dice_invalid");
    }
    expect(deck(t).hand.some((c) => c.defId === "curse_gamblers_feet")).toBe(
      true,
    );
  });

  test("when it is cast it lasts the catalog's duration and holds no lock", () => {
    const t = feet();
    ok(t, cast(card(t, "curse_gamblers_feet"), { diceRoll: 1 }));
    expect(instance(t).timed!.timer.duration).toEqual(
      forSize(timedOf("curse_gamblers_feet").duration as never, "S"),
    );
    askOk(t);
    t.sim.advance(instance(t).timed!.timer.duration);
    expect(instance(t).status).toBe("ended");
  });

  test("the fizzle is for the hider team only", async () => {
    const { gameVisibility } = await import("../events.ts");
    const { NO_REVEALS } = await import("../visibility.ts");
    const t = feet();
    ok(t, cast(card(t, "curse_gamblers_feet"), { diceRoll: 2 }));
    const e = eventsOf(t, "CurseFizzled")[0]!;
    expect(gameVisibility.project(e, { class: "seeker_side" }, NO_REVEALS))
      .toBeNull();
    expect(gameVisibility.project(e, { class: "hider_team" }, NO_REVEALS))
      .not.toBeNull();
  });
});

describe("penalty watches", () => {
  const PHOTO = [{ kind: "photo", ref: "media-1" }];
  const award = (defId: string, size: Size = "S") => {
    const w = cardDef(defId)!.effects.find((e) => e.type === "watch");
    if (w?.type !== "watch") throw new Error(defId);
    return forSize(w.award, size);
  };
  const report = (t: T, id: string) =>
    ok(t, intent("ReportWatchFailure", { curseId: id } as never), B1);

  const watched: readonly [
    string,
    Record<string, number>,
    (t: T) => Record<string, unknown>,
  ][] = [
    [
      "curse_egg_partner",
      { curse_egg_partner: 1, tb_2_3_5: 2 },
      (t) => ({
        discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
      }),
    ],
    [
      "curse_lemon_phylactery",
      { curse_lemon_phylactery: 1, veto: 1 },
      (t) => ({ discard: { cardIds: [card(t, "veto")] } }),
    ],
    ["curse_water_weight", { curse_water_weight: 1 }, () => ({})],
  ];

  for (const [defId, counts, payment] of watched) {
    test(`${defId}: the watch waits for the gate, then awards the catalog's time`, () => {
      const t = toSeeking(counts);
      drawAll(t);
      ok(t, cast(card(t, defId), payment(t)));
      const id = instance(t).id;
      expect(instance(t)).toMatchObject({
        status: "active",
        gate: { status: "open" },
        watch: { once: true, status: "pending_gate" },
      });
      expect(
        code(t, intent("ReportWatchFailure", { curseId: id } as never), B1),
      ).toBe("error.curse_watch_inactive");
      ok(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
        B2,
      );
      expect(
        ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST),
      ).toEqual(["CurseClearConfirmed", "WatchRegistered"]);
      expect(instance(t)).toMatchObject({
        status: "active",
        watch: { status: "active" },
      });
      // The lock is free once the gate is cleared; the watch is not one.
      askOk(t);
      expect(report(t, id)).toEqual([
        "CurseWatchTriggered",
        "SettlementPromptAnswered",
        "BonusAwarded",
        "CurseEnded",
      ]);
      expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([
        award(defId),
      ]);
      expect(instance(t)).toMatchObject({
        status: "ended",
        endReason: "watch_triggered",
      });
    });

    test(`${defId}: the award follows the game size`, () => {
      for (const size of SIZES) {
        const t = toSeeking(counts, { size });
        drawAll(t);
        ok(t, cast(card(t, defId), payment(t)));
        const id = instance(t).id;
        ok(
          t,
          intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
          B2,
        );
        ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST);
        report(t, id);
        expect(run(t).scoring.awards[0]!.amount, size).toEqual(
          award(defId, size),
        );
      }
    });

    test(`${defId}: an unreported watch goes to the settlement prompt`, () => {
      const t = toSeeking(counts);
      drawAll(t);
      ok(t, cast(card(t, defId), payment(t)));
      const id = instance(t).id;
      ok(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
        B2,
      );
      ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST);
      ok(t, intent("ClaimFound"), B1);
      ok(t, intent("ConfirmFound"), HOST);
      expect(run(t).scoring.watches).toMatchObject([
        { award: award(defId), answer: null },
      ]);
    });
  }

  test("Egg Partner and Lemon Phylactery cannot be cast in the end game", () => {
    for (const [defId, counts, payment] of watched.slice(0, 2)) {
      const t = toSeeking(counts);
      drawAll(t);
      expect(cardDef(defId)!.notInEndGame).toBe(true);
      ok(t, intent("DeclareEndGame"), HOST);
      expect(code(t, cast(card(t, defId), payment(t)))).toBe(
        "error.curse_not_in_end_game",
      );
    }
  });

  test("Water Weight needs every seeker near water when it is cast", () => {
    const t = toSeeking({ curse_water_weight: 1 });
    drawAll(t);
    const water = cardDef("curse_water_weight")!.costs.find((c) =>
      c.type === "condition"
    );
    expect(water).toBeDefined();
    if (water?.type === "condition") {
      t.conditions.results.set(water.id, FAIL);
    }
    expect(code(t, cast(card(t, "curse_water_weight")))).toBe(
      "error.curse_condition_failed",
    );
    expect(curses(t)).toHaveLength(0);
  });
});
