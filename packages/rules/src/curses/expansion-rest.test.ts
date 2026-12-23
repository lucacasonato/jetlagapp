// The rest of the expansion curses (RULES-11b): Plagued Word, Passenger
// Princess, the claimable subgames, Divine Blessing, Open Mind, and a cast of
// every expansion curse from its catalog entry.
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { ALL_CARDS } from "../catalog/all-cards.ts";
import type { CardDef } from "../catalog/card-schema.ts";
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";
import {
  B1,
  B2,
  card,
  code,
  curses,
  deck,
  drawAll,
  HOST,
  intent,
  ok,
  run,
  type T,
  toSeeking,
} from "./scenario.ts";

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);
const instance = (t: T, n = 0) => curses(t)[n]!;

function ask(t: T, catalogId: string, at = NEAR) {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), at),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1 as never,
  );
}
const answer = (t: T) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId: run(t).questions.at(-1)!.id,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
    } as never),
  );
const play = (counts: Record<string, number>) => {
  const t = toSeeking(counts);
  drawAll(t);
  return t;
};

describe("Curse of the Plagued Word", () => {
  const plagued = () => {
    const t = play({ x_curse_plagued_word: 1 });
    ok(t, cast(card(t, "x_curse_plagued_word")));
    return t;
  };

  test("every question makes a public zone around where it was asked", () => {
    const t = plagued();
    expect(instance(t).timed!.timer.duration).toEqual(minutes(60));
    expect(ask(t, "radar.r1").ok).toBe(true);
    expect(instance(t).special).toEqual({
      kind: "area_ban",
      zones: [{
        questionId: run(t).questions[0]!.id,
        center: { lat: NEAR.lat, lon: NEAR.lon },
      }],
    });
  });

  test("an ask inside a zone is refused, by the port, until the curse expires", () => {
    const t = plagued();
    ask(t, "radar.r1");
    answer(t);
    t.conditions.constraints.set("question_area_ban", {
      check: "computed",
      pass: false,
      facts: {},
    });
    const r = ask(t, "radar.r2");
    expect(!r.ok && r.error.code).toBe("error.curse_area_banned");
    expect(t.conditions.constraintRequests.at(-1)).toMatchObject({
      constraint: "question_area_ban",
      reference: { lat: NEAR.lat, lon: NEAR.lon },
    });
    t.sim.advance(minutes(60));
    expect(instance(t).status).toBe("ended");
    expect(ask(t, "radar.r2").ok).toBe(true);
  });
});

describe("Curse of the Passenger Princess", () => {
  test("the hider names one seeker; it lasts the size's time", () => {
    const t = play({ x_curse_passenger_princess: 1, tb_2_3_5: 3 });
    const pay = {
      discard: {
        cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)],
      },
    };
    expect(code(t, cast(card(t, "x_curse_passenger_princess"), pay))).toBe(
      "error.curse_member_required",
    );
    // A hider team member is not a seeker.
    expect(
      code(
        t,
        cast(card(t, "x_curse_passenger_princess"), {
          ...pay,
          params: { member: HOST },
        }),
      ),
    ).toBe("error.curse_member_required");
    ok(
      t,
      cast(card(t, "x_curse_passenger_princess"), {
        ...pay,
        params: { member: B2 },
      }),
    );
    expect(instance(t)).toMatchObject({
      params: { member: B2 },
      timed: { ruleId: "passenger_princess" },
    });
    expect(instance(t).timed!.timer.duration).toEqual(minutes(30));
    t.sim.advance(minutes(30));
    expect(instance(t).status).toBe("ended");
  });
});

describe("claimable subgames (Mind Meld, Oracle, Pong)", () => {
  test("the seekers claim, the hider confirms: cleared", () => {
    const t = play({ x_curse_mind_meld: 1, tb_2_3_5: 2 });
    ok(
      t,
      cast(card(t, "x_curse_mind_meld"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(instance(t).gate).toMatchObject({ by: "subgame", status: "open" });
    ok(
      t,
      intent("ClaimCurseClear", {
        curseId: instance(t).id,
        evidence: [],
      } as never),
      B1,
    );
    ok(t, intent("ConfirmCurseClear", { curseId: instance(t).id } as never));
    expect(instance(t).status).toBe("ended");
  });

  test("a disputed claim is a failed attempt: the wait starts", () => {
    const t = play({ x_curse_oracle: 1, tb_2_3_5: 3 });
    ok(
      t,
      cast(card(t, "x_curse_oracle"), {
        discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
      }),
    );
    const id = instance(t).id;
    const claim = () =>
      t.sim.submit(
        intent("ClaimCurseClear", { curseId: id, evidence: [] } as never),
        B1 as never,
      );
    expect(claim().ok).toBe(true);
    ok(t, intent("DisputeCurseClear", { curseId: id } as never));
    const early = claim();
    expect(!early.ok && early.error.code).toBe("error.curse_cooldown_active");
    t.sim.advance(minutes(1));
    expect(claim().ok).toBe(true);
  });
});

describe("Curse of the Divine Blessing and Curse of the Open Mind", () => {
  test("Divine Blessing keeps everything drawn for the rest of the run", () => {
    const t = play({ x_curse_divine_blessing: 1, curse_right_turn: 3 });
    ok(
      t,
      cast(card(t, "x_curse_divine_blessing"), {
        discard: {
          cardIds: [0, 1, 2].map((n) => card(t, "curse_right_turn", n)),
        },
      }),
    );
    expect(deck(t).modifiers.divineBlessing).toBe(true);
    expect(instance(t).status).toBe("ended");
  });

  test("Open Mind lifts the hand limit; Discard Me can pay", () => {
    const t = play({ x_curse_open_mind: 1, x_discard_me: 1, tb_2_3_5: 4 });
    ok(
      t,
      cast(card(t, "x_curse_open_mind"), {
        discard: { discardMe: card(t, "x_discard_me") },
      }),
    );
    expect(deck(t).unlimited).toBe(true);
    // The rest of the hand stays (E-14).
    expect(deck(t).hand.filter((c) => c.defId === "tb_2_3_5")).toHaveLength(4);
  });
});

// ---------------------------------------------------------------------------
// Every expansion curse, cast from its catalog entry.

const CURSES = ALL_CARDS.filter((c) =>
  c.set === "expansion1" && c.kind === "curse"
);

/**
 * Deck-modifying curses and the Sniper need deck or run machinery that is not
 * built yet. They cast and pay their costs (RULES-09) but their effect does
 * nothing. TODO(RULES-11b follow-up).
 */
const NOT_YET: ReadonlySet<string> = new Set([
  "x_curse_five_minute_king",
  "x_curse_prophet",
  "x_curse_empty_mind",
  "x_curse_sniper",
]);

/** A cast payload that pays for `def` from the standard hand. */
function payment(t: T, def: CardDef): Record<string, unknown> {
  const cardIds: string[] = [];
  const used = new Map<string, number>();
  const take = (defId: string, n = 1) => {
    for (let i = 0; i < n; i++) {
      const at = used.get(defId) ?? 0;
      used.set(defId, at + 1);
      cardIds.push(card(t, defId, at));
    }
  };
  const payload: Record<string, unknown> = {};
  const assertions: string[] = [];
  for (const cost of def.costs) {
    switch (cost.type) {
      case "discard_any":
        take("tb_2_3_5", cost.count);
        break;
      case "discard_kind":
        take(
          cost.kind === "curse"
            ? "curse_right_turn"
            : cost.kind === "powerup"
            ? "x_discard3_draw4"
            : "tb_2_3_5",
          cost.count,
        );
        break;
      case "discard_def":
        take(cost.defIds[0]!, cost.count);
        break;
      case "discard_time_minutes":
        take("tb_12_18_30");
        break;
      case "dice":
        payload["diceRoll"] = 2;
        break;
      case "physical":
        payload["evidence"] = physicalEvidence(cost.evidence);
        if (cost.record !== undefined) {
          payload["record"] = cost.record === "category" ||
              cost.record === "attributes"
            ? "x"
            : 3;
        }
        break;
      case "condition":
        assertions.push(cost.id);
        break;
      case "share_home_address":
        payload["homeAddress"] = "Somewhere 1";
        break;
    }
  }
  if (cardIds.length > 0 && !def.costs.some((c) => c.type === "discard_hand")) {
    payload["discard"] = { cardIds };
  }
  if (assertions.length > 0) payload["assertions"] = assertions;
  if (def.effects.some((e) => e.type === "secret_question_trap")) {
    payload["secret"] = "radar.r3";
  }
  if (def.effects.some((e) => e.type === "role_assignment")) {
    payload["params"] = { member: B2 };
  }
  return payload;
}

const physicalEvidence = (kinds: readonly string[]) => [
  { kind: kinds[0] ?? "photo", ref: "media-1" },
];

describe("every expansion curse", () => {
  test("the catalog has fifty, and four wait for deck and run machinery", () => {
    expect(CURSES).toHaveLength(50);
    for (const id of NOT_YET) expect(CURSES.map((c) => c.id)).toContain(id);
  });

  for (const def of CURSES.filter((c) => !NOT_YET.has(c.id))) {
    test(`${def.id} casts and is public`, () => {
      const t = play({
        [def.id]: 1,
        tb_2_3_5: 6,
        tb_12_18_30: 1,
        curse_right_turn: 3,
        veto: 1,
        randomize: 1,
        x_discard3_draw4: 1,
        x_discard_me: 1,
      });
      const pay = payment(t, def);
      const timed = def.costs.some((c) =>
        c.type === "physical" &&
        (c.timer !== undefined || c.mustCastImmediately === true)
      );
      if (timed) {
        ok(t, intent("StartCurseCost", { cardId: card(t, def.id) } as never));
        pay["castId"] = run(t).curses.casting!.castId;
      }
      const events = ok(t, cast(card(t, def.id), pay));
      expect(events).toContain("CurseCast");
      const c = curses(t).at(-1)!;
      expect(c.defId).toBe(def.id);
      // The state holds what the catalog says the curse does.
      for (const e of def.effects) {
        if (e.type === "gate") expect(c.gate).not.toBeNull();
        if (e.type === "next_question_constraint") {
          expect(c.constraint).toMatchObject({ remaining: e.count });
        }
        if (e.type === "timed_restriction") expect(c.timed).not.toBeNull();
      }
    });
  }
});
