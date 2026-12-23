// The curse lifecycle with the two reference curses: Mediocre Travel Agent
// (conditions, gate with dwell, claim and confirm, penalty watch) and Jammed
// Door (discard cost, timer, per-doorway cooldowns). Bridge Troll covers the
// next-question constraint (01 §2.6, §3.5, §5.4).
import { minutes, seconds } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { composeHooks, curseHooks } from "./hooks.ts";
import { outageGraceIntent } from "../run/state.ts";
import {
  A2,
  B1,
  B2,
  C1,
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
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";

const DEST = { lat: 47.001, lon: 8.001 };
const PHOTO = [{ kind: "photo", ref: "media-1" }];

const cast = (cardId: string, extra: Record<string, unknown> = {}) =>
  intent("CastCurse", { cardId, ...extra } as never);

function ask(t: T, catalogId = "radar.r1", actor = B1) {
  return t.sim.submit(
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    actor as never,
  );
}
const askCode = (t: T, catalogId = "radar.r1") => {
  const r = ask(t, catalogId);
  if (r.ok) throw new Error("expected a rejection");
  return r.error.code;
};
const askOk = (t: T, catalogId = "radar.r1") => {
  const r = ask(t, catalogId);
  if (!r.ok) throw new Error(`ask rejected: ${r.error.code}`);
  return r.events.map((e) => e.type);
};
const answer = (t: T) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId: run(t).questions.at(-1)!.id,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
    } as never),
  );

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

const instance = (t: T, n = 0) => curses(t)[n]!;
const types = (t: T) => t.sim.events.map((e) => e.type);

function castAgent(deckExtra: Record<string, number> = {}) {
  const t = toSeeking({ curse_mediocre_travel_agent: 1, ...deckExtra });
  drawAll(t);
  const events = ok(
    t,
    cast(card(t, "curse_mediocre_travel_agent"), {
      params: { destination: DEST },
    }),
  );
  return { t, events };
}

describe("Mediocre Travel Agent", () => {
  test("a cast makes a public curse that blocks questions and the lock", () => {
    const { t, events } = castAgent();
    expect(events).toEqual([
      "CurseConditionsEvaluated",
      "CardsDiscarded",
      "CurseCast",
    ]);
    const c = instance(t);
    expect(c).toMatchObject({
      defId: "curse_mediocre_travel_agent",
      status: "active",
      params: { destination: DEST },
      gate: { status: "open", dwell: minutes(5), blocks: ["questions"] },
      watch: { status: "pending_gate", once: true, award: minutes(30) },
    });
    expect(deck(t).inPlay.map((x) => x.id)).toEqual([c.cardId]);
    expect(askCode(t)).toBe("error.curse_gate_open");
  });

  test("the seekers must dwell, then claim with a photo; the hider confirms", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    const claim = (evidence: unknown = PHOTO, actor = B1) =>
      code(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence } as never),
        actor,
      );
    expect(claim()).toBe("error.curse_dwell_not_met");
    expect(code(t, intent("StartCurseDwell", { curseId: id } as never), HOST))
      .toBe("error.not_a_seeker");
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B2);
    t.sim.advance(minutes(4));
    expect(claim()).toBe("error.curse_dwell_not_met");
    t.sim.advance(minutes(1));
    expect(claim([])).toBe("error.curse_evidence_required");
    expect(claim([{ kind: "link", ref: "x" }])).toBe(
      "error.curse_evidence_required",
    );
    expect(claim(PHOTO, HOST)).toBe("error.not_a_seeker");
    expect(
      ok(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
        B1,
      ),
    ).toEqual(["CurseClearClaimed"]);
    expect(instance(t).gate!.status).toBe("claimed");
    // Still blocked until the hider confirms.
    expect(askCode(t)).toBe("error.curse_gate_open");
    expect(
      code(
        t,
        intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
        B1,
      ),
    ).toBe("error.curse_claim_open");

    expect(
      code(t, intent("ConfirmCurseClear", { curseId: id } as never), B1),
    ).toBe("error.not_hider_team");
    expect(
      ok(t, intent("ConfirmCurseClear", { curseId: id } as never), A2),
    ).toEqual(["CurseClearConfirmed", "WatchRegistered"]);
    expect(instance(t)).toMatchObject({
      status: "active",
      gate: { status: "cleared", clearedVia: "hider" },
      watch: { status: "active" },
      attempts: [{ outcome: "success" }],
    });
    // The gate no longer blocks and the lock is free; the watch stays.
    expect(askOk(t)).toContain("QuestionAsked");
  });

  test("a dispute reopens the gate; the seekers may try again", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    expect(
      ok(t, intent("DisputeCurseClear", { curseId: id } as never), HOST),
    ).toEqual(["CurseClearDisputed", "DisputeOpened", "DisputeResolved"]);
    expect(instance(t)).toMatchObject({
      gate: { status: "open", claim: null },
      attempts: [{ outcome: "fail" }],
    });
    expect(askCode(t)).toBe("error.curse_gate_open");
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    expect(instance(t).attempts.map((a) => a.outcome)).toEqual([
      "fail",
      "pending_review",
    ]);
  });

  test("the claim confirms itself after 2 minutes of game clock", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    t.sim.advance(seconds(119));
    expect(instance(t).gate!.status).toBe("claimed");
    t.sim.advance(seconds(1));
    expect(instance(t).gate).toMatchObject({
      status: "cleared",
      clearedVia: "auto",
    });
    expect(eventsOf(t, "CurseClearConfirmed")[0]!.payload).toMatchObject({
      via: "auto",
      confirmedBy: null,
    });
    expect(eventsOf(t, "WatchRegistered")).toHaveLength(1);
  });

  test("a pause stops the claim timer", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    t.sim.advance(seconds(60));
    pause(t);
    t.sim.advance(minutes(30));
    expect(instance(t).gate!.status).toBe("claimed");
    resume(t);
    t.sim.advance(seconds(59));
    expect(instance(t).gate!.status).toBe("claimed");
    t.sim.advance(seconds(1));
    expect(instance(t).gate!.status).toBe("cleared");
  });

  test("outage grace extends the claim timer, nothing real-world", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    const claimedAt = t.clock.now();
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    // The server was down from +1:00 to +3:00; the auto-confirm fell inside.
    t.clock.set(claimedAt.add(minutes(3)));
    const from = claimedAt.add(minutes(1));
    const events = ok(
      t,
      outageGraceIntent({ from, to: t.clock.now() }),
      "system",
    );
    expect(events).toContain("CurseClaimDeadlineExtended");
    expect(instance(t).gate!.claim!.graceExtension.total("minute")).toBe(2);
    t.sim.advanceTo(claimedAt.add(minutes(3)).add(seconds(59)));
    expect(instance(t).gate!.status).toBe("claimed");
    t.sim.advanceTo(claimedAt.add(minutes(4)));
    expect(instance(t).gate!.status).toBe("cleared");
  });

  test("a watch failure awards the time at once and ends the curse", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    // Not before the gate is cleared.
    expect(
      code(t, intent("ReportWatchFailure", { curseId: id } as never), B1),
    ).toBe("error.curse_watch_inactive");
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST);
    expect(
      ok(t, intent("ReportWatchFailure", { curseId: id } as never), B2),
    ).toEqual([
      "CurseWatchTriggered",
      "SettlementPromptAnswered",
      "BonusAwarded",
      "CurseEnded",
    ]);
    expect(run(t).scoring.awards).toMatchObject([
      {
        amount: minutes(30),
        source: { kind: "curse_penalty", defId: "curse_mediocre_travel_agent" },
      },
    ]);
    expect(run(t).scoring.watches[0]!.answer).toBe("failed");
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "watch_triggered",
    });
    // The card left play for the discard pile.
    expect(deck(t).inPlay).toHaveLength(0);
    expect(deck(t).discardPile.map((c) => c.id)).toContain(instance(t).cardId);
    expect(
      code(t, intent("ReportWatchFailure", { curseId: id } as never), B1),
    ).toBe("error.unknown_curse");
  });

  test("an unreported watch goes to the settlement prompt", () => {
    const { t } = castAgent();
    const id = instance(t).id;
    ok(t, intent("StartCurseDwell", { curseId: id } as never), B1);
    t.sim.advance(minutes(5));
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST);
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), HOST);
    expect(run(t).phase).toBe("settlement");
    expect(run(t).scoring.watches).toMatchObject([
      { failure: "souvenir_lost", award: minutes(30), answer: null },
    ]);
    expect(code(t, intent("ScoreRun"), "system")).toBe(
      "error.settlement_watches_open",
    );
    ok(
      t,
      intent("AnswerSettlementPrompt", {
        watchId: run(t).scoring.watches[0]!.id,
        failed: false,
      }),
      B1,
    );
    ok(t, intent("ScoreRun"), "system");
  });

  test("timers do not run before the cast and stop after the run is found", () => {
    const { t } = castAgent();
    ok(t, intent("ClaimFound"), B1);
    // Nothing fires for a curse once the run is no longer seeking.
    expect(t.sim.nextDeadline()?.kind).not.toMatch(/^curse_/);
  });
});

describe("Jammed Door", () => {
  const door = () => {
    const t = toSeeking({
      curse_jammed_door: 1,
      curse_right_turn: 1,
      tb_2_3_5: 4,
    });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_jammed_door"), {
        discard: { cardIds: [card(t, "tb_2_3_5"), card(t, "tb_2_3_5", 1)] },
      }),
    );
    return t;
  };

  test("a timed restriction with no gate: questions stay open, the lock is free", () => {
    const t = door();
    expect(instance(t)).toMatchObject({
      status: "active",
      gate: null,
      timed: {
        ruleId: "jammed_door_dice",
        cooldown: minutes(5),
        expired: false,
      },
    });
    expect(askOk(t)).toContain("QuestionAsked");
    // The lock is free, so another curse can follow.
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(curses(t)).toHaveLength(2);
  });

  test("it expires after the duration of game clock and then ends", () => {
    const t = door();
    t.sim.advance(minutes(29));
    expect(instance(t).status).toBe("active");
    t.sim.advance(minutes(1));
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "expired",
      timed: { expired: true },
    });
    expect(types(t).slice(-2)).toEqual(["CurseExpired", "CurseEnded"]);
    expect(deck(t).inPlay).toHaveLength(0);
  });

  test("a pause moves the expiry; a Move window would not", () => {
    const t = door();
    t.sim.advance(minutes(10));
    pause(t);
    t.sim.advance(minutes(60));
    resume(t);
    t.sim.advance(minutes(19));
    expect(instance(t).status).toBe("active");
    t.sim.advance(minutes(1));
    expect(instance(t).status).toBe("ended");
  });

  test("doorways have their own cooldowns, which end with the curse", () => {
    const t = door();
    const id = instance(t).id;
    const start = (key: string, actor = B1) =>
      intent("StartCurseCooldown", { curseId: id, key } as never) && {
        i: intent("StartCurseCooldown", { curseId: id, key } as never),
        actor,
      };
    const s1 = start("doorway:front");
    expect(ok(t, s1.i, s1.actor)).toEqual(["CurseCooldownStarted"]);
    const s2 = start("doorway:front");
    expect(code(t, s2.i, s2.actor)).toBe("error.curse_cooldown_active");
    const s3 = start("doorway:back");
    ok(t, s3.i, s3.actor);
    const s4 = start("doorway:front", HOST);
    expect(code(t, s4.i, s4.actor)).toBe("error.not_a_seeker");
    expect(
      code(
        t,
        intent("StartCurseCooldown", { curseId: id, key: "" } as never),
        B1,
      ),
    )
      .toBe("error.curse_cooldown_key");
    expect(instance(t).cooldowns.map((c) => c.key)).toEqual([
      "doorway:front",
      "doorway:back",
    ]);
    // After 5 minutes the front doorway may be tried again.
    t.sim.advance(minutes(5));
    const s5 = start("doorway:front");
    ok(t, s5.i, s5.actor);
    t.sim.advance(minutes(25));
    expect(instance(t).cooldowns).toHaveLength(0);
    expect(instance(t).status).toBe("ended");
    const s6 = start("doorway:front");
    expect(code(t, s6.i, s6.actor)).toBe("error.unknown_curse");
  });

  test("a curse without cooldowns refuses them", () => {
    const t = toSeeking({ curse_right_turn: 1, tb_2_3_5: 1 });
    drawAll(t);
    ok(
      t,
      cast(card(t, "curse_right_turn"), {
        discard: { cardIds: [card(t, "tb_2_3_5")] },
      }),
    );
    expect(
      code(
        t,
        intent(
          "StartCurseCooldown",
          { curseId: instance(t).id, key: "k" } as never,
        ),
        B1,
      ),
    ).toBe("error.curse_no_cooldown");
  });

  test("the expiry is not moved by an outage (a real-world timer)", () => {
    const t = door();
    const castAt = instance(t).castAt;
    t.clock.set(castAt.add(minutes(20)));
    ok(
      t,
      outageGraceIntent({ from: castAt.add(minutes(5)), to: t.clock.now() }),
      "system",
    );
    expect(eventsOf(t, "CurseClaimDeadlineExtended")).toHaveLength(0);
    t.sim.advanceTo(castAt.add(minutes(30)));
    expect(instance(t).status).toBe("ended");
  });
});

describe("next-question constraints", () => {
  test("Bridge Troll: the next question needs the seekers' declaration", () => {
    const t = toSeeking({ curse_bridge_troll: 1 });
    drawAll(t);
    ok(t, cast(card(t, "curse_bridge_troll")));
    const c = instance(t);
    expect(c.constraint).toMatchObject({
      constraintId: "under_bridge",
      remaining: 1,
      satisfied: false,
    });
    expect(askCode(t)).toBe("error.curse_constraint_unmet");
    expect(
      code(
        t,
        intent("SatisfyCurseConstraint", { curseId: c.id } as never),
        HOST,
      ),
    ).toBe("error.not_a_seeker");
    ok(t, intent("SatisfyCurseConstraint", { curseId: c.id } as never), C1);
    expect(
      code(t, intent("SatisfyCurseConstraint", { curseId: c.id } as never), B1),
    ).toBe("error.curse_constraint_satisfied");
    expect(askOk(t)).toEqual([
      "QuestionAsked",
      "AnswerComputed",
      "CurseCounterDecremented",
      "CurseEnded",
    ]);
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "counter_exhausted",
      constraint: { remaining: 0 },
    });
    // The curse is over: the next question is free of it.
    answer(t);
    expect(askOk(t, "radar.r2")).toEqual(["QuestionAsked", "AnswerComputed"]);
  });

  test("Bridge Troll holds the curse lock until the question is asked", () => {
    const t = toSeeking({
      curse_bridge_troll: 1,
      curse_right_turn: 1,
      tb_2_3_5: 1,
    });
    drawAll(t);
    ok(t, cast(card(t, "curse_bridge_troll")));
    expect(
      code(
        t,
        cast(card(t, "curse_right_turn"), {
          discard: { cardIds: [card(t, "tb_2_3_5")] },
        }),
      ),
    ).toBe("error.curse_lock_held");
  });

  test("Ransom Note needs a photo with the declaration; a count of three counts down", () => {
    const t = toSeeking({ curse_ransom_note: 1 });
    drawAll(t);
    const id = card(t, "curse_ransom_note");
    ok(t, intent("StartCurseCost", { cardId: id }));
    ok(t, cast(id, { evidence: PHOTO }));
    const c = instance(t);
    expect(c.constraint!.constraintId).toBe("ransom_note_photo_attached");
    expect(
      code(t, intent("SatisfyCurseConstraint", { curseId: c.id } as never), B1),
    ).toBe("error.curse_evidence_required");
    ok(
      t,
      intent(
        "SatisfyCurseConstraint",
        { curseId: c.id, evidence: PHOTO } as never,
      ),
      B1,
    );
    expect(instance(t).constraint!.evidence).toEqual(PHOTO);
    askOk(t);
  });

  test("a count above one needs the declaration again each time", () => {
    const t = toSeeking({ x_curse_freewheeler: 1 });
    drawAll(t);
    t.conditions.results.set("seekers_far_from_hider", {
      check: "computed",
      pass: true,
      seekers: [],
      facts: {},
    });
    ok(t, cast(card(t, "x_curse_freewheeler")));
    const id = instance(t).id;
    for (let remaining = 3; remaining > 0; remaining--) {
      expect(askCode(t)).toBe("error.curse_constraint_unmet");
      ok(t, intent("SatisfyCurseConstraint", { curseId: id } as never), B1);
      askOk(t);
      expect(instance(t).constraint!.remaining).toBe(remaining - 1);
      if (remaining > 1) {
        answer(t);
        t.sim.advance(minutes(1));
      }
    }
    expect(instance(t).status).toBe("ended");
  });
});

describe("rewards and penalties", () => {
  test("a forfeit cost takes the next on-time reward", () => {
    const t = toSeeking({ curse_impressionable_consumer: 1, tb_2_3_5: 6 });
    drawAll(t);
    const handBefore = deck(t).hand.length;
    ok(t, cast(card(t, "curse_impressionable_consumer")));
    const id = instance(t).id;
    ok(
      t,
      intent("ClaimCurseClear", { curseId: id, evidence: PHOTO } as never),
      B1,
    );
    ok(t, intent("ConfirmCurseClear", { curseId: id } as never), HOST);
    expect(instance(t).status).toBe("active");
    askOk(t);
    const events = answer(t);
    expect(events).toContain("QuestionClosed");
    expect(events).not.toContain("QuestionRewardEarned");
    expect(events.slice(-2)).toEqual(["CurseRewardForfeitUsed", "CurseEnded"]);
    expect(instance(t).endReason).toBe("forfeit_used");
    expect(deck(t).hand.length).toBe(handBefore - 1);
  });

  test("a repeating watch awards every report and never ends the curse", () => {
    // Endless Tumble: a hit awards 10 minutes, each time.
    const t = toSeeking({ curse_endless_tumble: 1 });
    drawAll(t);
    ok(t, cast(card(t, "curse_endless_tumble"), { diceRoll: 1 }));
    const id = instance(t).id;
    expect(instance(t).watch).toMatchObject({ once: false, status: "active" });
    for (const by of [B1, HOST]) {
      expect(
        ok(t, intent("ReportWatchFailure", { curseId: id } as never), by),
      ).toEqual(["CurseWatchTriggered", "BonusAwarded"]);
    }
    expect(run(t).scoring.awards.map((a) => a.amount)).toEqual([
      minutes(10),
      minutes(10),
    ]);
    expect(instance(t)).toMatchObject({
      status: "active",
      watch: { triggers: 2 },
    });
    expect(run(t).scoring.watches).toHaveLength(0);
  });

  test("a gate clears by itself when its auto-clear timer runs out (Seabird)", () => {
    const t = toSeeking({ x_curse_seabird: 1 });
    drawAll(t);
    ok(t, cast(card(t, "x_curse_seabird")));
    expect(instance(t).autoClear).not.toBeNull();
    expect(askCode(t)).toBe("error.curse_gate_open");
    t.sim.advance(minutes(29));
    expect(instance(t).gate!.status).toBe("open");
    t.sim.advance(minutes(1));
    expect(instance(t)).toMatchObject({
      status: "ended",
      endReason: "cleared",
      gate: { clearedVia: "timeout" },
    });
    expect(askOk(t)).toContain("QuestionAsked");
  });
});

describe("hooks and visibility", () => {
  test("composeHooks: any ban counts, the first refusal wins, forfeits add up", () => {
    const hooks = composeHooks(
      { banned: () => false, askGate: () => null },
      {
        banned: () => true,
        askGate: () => ({ code: "error.second" }),
        rewardModifiers: () => ({ forfeited: true, chaliceBonusDraw: 1 }),
      },
      {
        askGate: () => ({ code: "error.third" }),
        rewardModifiers: () => ({ chaliceBonusDraw: 1, soothsayerFactor: 3 }),
      },
    );
    const state = {} as never;
    expect(hooks.banned!(state, {} as never)).toBe(true);
    expect(hooks.askGate!({} as never)).toEqual({ code: "error.second" });
    expect(hooks.rewardModifiers!(state, "q")).toEqual({
      forfeited: true,
      chaliceBonusDraw: 2,
      soothsayerFactor: 3,
    });
    expect(curseHooks().askGate!({ state: { runs: [] } } as never)).toBeNull();
  });

  test("seekers see the cast and its outcomes, never the inputs or the fizzles", async () => {
    const { gameVisibility } = await import("../events.ts");
    const { NO_REVEALS } = await import("../visibility.ts");
    const { t } = castAgent({ curse_gamblers_feet: 1 });
    const project = (viewer: "hider_team" | "seeker_side", revealed = false) =>
      t.sim.events.flatMap((e) => {
        const p = gameVisibility.project(
          e,
          { class: viewer },
          revealed
            ? { ...NO_REVEALS, revealedRuns: new Set([run(t).id]) }
            : NO_REVEALS,
        );
        return p === null || !e.type.startsWith("Curse") ? [] : [p];
      });
    const seekers = project("seeker_side");
    expect(seekers.map((e) => e.type)).toEqual(["CurseCast"]);
    expect(JSON.stringify(seekers)).not.toContain("report");
    expect(
      (seekers[0]!.payload as { cost: { conditions: unknown[] } }).cost
        .conditions,
    ).toHaveLength(2);
    expect(project("hider_team").map((e) => e.type)).toEqual([
      "CurseConditionsEvaluated",
      "CurseCast",
    ]);
    // After the run, the inputs open up.
    expect(project("seeker_side", true).map((e) => e.type)).toEqual([
      "CurseConditionsEvaluated",
      "CurseCast",
    ]);
  });
});
