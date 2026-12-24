// Base-game edge cases of 01 §10 (RULES-14).
//
// Every E-number below is a scenario test, either in this file or in the file
// named in the map. A case that needs an expansion card belongs to RULES-15
// and is listed under "expansion".
//
// Where the case is tested (file : test):
//   E-1   run/machine.test.ts : "no station at the end of the hiding period (E-1)"
//   E-2   curses/base/gating.test.ts (E-2)
//   E-3   powerups/powerups.test.ts : "a pending question stays answerable ... (E-3)"
//   E-4   this file
//   E-5   questions/deadlines.test.ts : "a pause freezes the deadline ... (E-5)"
//   E-6   this file
//   E-7   curses/restrictions.test.ts (E-7)
//   E-8   curses/restrictions.test.ts (E-8)
//   E-9   curses/restrictions.test.ts (E-9)
//   E-11  questions/resolutions.test.ts (E-11)
//   E-12  powerups/powerups.test.ts and questions/deadlines.test.ts (E-12)
//   E-13  curses/restrictions.test.ts (E-13)
//   E-14  curses/restrictions.test.ts (E-14)
//   E-16  curses/casting.test.ts : "discard minutes: whole fixed bonuses, ..."
//   E-17  run/machine.test.ts : "any hider-team player can switch it (R4, E-17)"
//   E-18  curses/base/gating.test.ts (E-18)
//   E-19  curses/base/gating.test.ts (E-19)
//   E-20  curses/base/gating.test.ts (E-20)
//   E-33  this file
//   E-34  run/cards.test.ts : "the hand over the limit blocks scoring until the hider discards"
//   E-35  powerups/powerups.test.ts : "a copy of Move discards the whole hand ... (E-35)"
//   E-36  this file
//   E-37  run/machine.test.ts : "during the hiding period the run did not hide, ..."
//   E-39  questions/asking.test.ts (E-39)
//   E-41  curses/base/gating.test.ts (E-41)
//   E-42  delivery/delivery.test.ts : "curse cost: the hider's own location
//         never falls back, a seeker's does", and "queued intents are judged
//         one by one"
//   E-43  deck/deck.test.ts : "a short deck takes what is left, then the shuffled discard pile"
//   E-46  questions/answers.test.ts (E-46)
//   E-47  questions/answers.test.ts (E-47)
//   E-48  delivery/delivery.test.ts : "an answer tapped in time but received late is late"
//   E-49  questions/answers.test.ts (E-49)
//   E-50  corrections/corrections.test.ts : "needs_wrong_input" (the map never counts as wrong)
//   E-53  powerups/powerups.test.ts and questions/resolutions.test.ts (E-53)
//   E-54  questions/resolutions.test.ts (E-54)
//   E-55  game/machine.test.ts : "resumes at once with no request, and names who had not approved"
//   E-56  game/machine.test.ts : "the host starts the day at any time, with confirmation, if a team is missing"
//   E-57  this file
//   E-58  this file
//   E-60  questions/asking.test.ts (E-60)
//
// Expansion (RULES-15): E-10, E-15, E-21 to E-32, E-38, E-40, E-44, E-45,
// E-51, E-52, E-59. Their cards are expansion cards. Some already have tests
// from RULES-11a to RULES-11c (E-25, E-28, E-29, E-30, E-40, E-44, E-59).
import { FakeClock, hours, minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import {
  A2,
  B1,
  B2,
  C1,
  code,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  runAt,
  setup,
  type T,
  toSeeking,
} from "./corrections/scenario.ts";
import { mayQueueOffline } from "./delivery/classes.ts";
import { gameMachine } from "./game/machine.ts";
import { scheduleProblem } from "./game/schedule.ts";
import { clockStateOf, initialGameState } from "./game/state.ts";
import type { Id } from "./harness.ts";
import {
  A,
  B,
  C,
  fixAt,
  HIDER,
  NEAR,
  roster,
  ZONE,
} from "./questions/scenario.ts";
import { runHiderClock } from "./run/machine.ts";
import { Simulation } from "./simulation.ts";

const draw = (t: T, n: number) =>
  ok(
    t,
    intent("GrantDraw", {
      source: { kind: "powerup", cardId: "x" },
      draw: n,
      keep: "all",
    } as never),
    "system",
  );

/** Draws one card at a time until a card of `defId` is in the hand. */
function drawUntil(t: T, defId: string) {
  for (let i = 0; i < 20; i++) {
    const found = run(t).deck.hand.find((c) => c.defId === defId);
    if (found !== undefined) return found.id;
    draw(t, 1);
  }
  throw new Error(`${defId} never came`);
}

const ask = (t: T, catalogId = "radar.r1") =>
  ok(
    t,
    intent("AskQuestion", {
      catalogId,
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1,
  );

const answer = (t: T) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId: run(t).questions.at(-1)!.id,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
    } as never),
    HOST,
  );

const clockMinutes = (t: T) =>
  runHiderClock(t.sim.state, run(t), t.clock.now()).total({ unit: "minute" });

describe("E-4 pause during the hiding period", () => {
  test("the countdown stops, every player gets a resume position, and it goes on after", () => {
    const t = setup({ tb_2_3_5: 3 });
    ok(
      t,
      intent("StartGame", {
        hidingOrder: [A, B, C],
        rngSeedCommitment: "abc",
        startLocation: null,
      }),
    );
    ok(t, intent("StartHidingPeriod"));
    t.sim.advance(minutes(10));
    ok(t, intent("Pause", { reason: "safety" }), B1);
    expect(clockStateOf(t.sim.state.game)).toBe("paused");
    expect(t.machine.nextDeadlines(t.sim.state).map((d) => d.kind)).not
      .toContain("hiding_period_end");
    // One position per player, each only for its owner.
    expect(
      eventsOf(t, "ResumePositionPinned").map((e) => e.payload.membershipId)
        .sort(),
    ).toEqual([A2, B1, B2, C1, HOST].sort());
    t.sim.advance(hours(3));
    expect(run(t).phase).toBe("hiding_period");
    ok(t, intent("ApproveResume"), B1);
    ok(t, intent("ApproveResume"), HOST);
    expect(clockStateOf(t.sim.state.game)).toBe("active");
    t.sim.advance(minutes(19));
    expect(run(t).phase).toBe("hiding_period");
    t.sim.advance(minutes(1));
    expect(run(t).phase).toBe("seeking");
  });
});

describe("E-6 hider caught with Duplicate in hand", () => {
  const caught = (deck: Record<string, number>, draws: number) => {
    const t = toSeeking(deck);
    draw(t, draws);
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), HOST);
    ok(t, intent("ScoreRun"), "system");
    return runAt(t, 0).scoring.score!;
  };

  test("it copies the best time bonus in the hand", () => {
    const score = caught({ duplicate: 1, tb_2_3_5: 1, tb_4_6_10: 1 }, 3);
    // Small game: 4 min is the best bonus, so the copy is worth 4 min.
    expect(score.duplicate.total({ unit: "minute" })).toBe(4);
    expect(score.handFixed.total({ unit: "minute" })).toBe(6);
  });

  test("it is worth nothing when there is no time bonus", () => {
    const score = caught({ duplicate: 1, move: 1 }, 2);
    expect(score.duplicate.total({ unit: "minute" })).toBe(0);
    expect(score.handFixed.total({ unit: "minute" })).toBe(0);
  });
});

describe("E-33 hider found while a draw offer is open", () => {
  test("the hider may still resolve the offer, and play nothing else", () => {
    const t = toSeeking({ move: 2, tb_2_3_5: 8 });
    const move = drawUntil(t, "move");
    const rest = run(t).deck.hand.filter((c) => c.id !== move).map((c) => c.id);
    if (rest.length > 0) {
      ok(t, intent("DiscardCards", { cardIds: rest } as never));
    }
    ask(t);
    answer(t);
    expect(run(t).deck.offer).not.toBeNull();
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), HOST);
    expect(run(t).phase).toBe("settlement");
    // Cards earned before the claim stay earned.
    expect(run(t).deck.offer).not.toBeNull();
    expect(code(t, intent("PlayMove", { cardId: move } as never))).toBe(
      "error.run_not_seeking",
    );
    const offer = run(t).deck.offer!;
    ok(
      t,
      intent("ResolveDrawOffer", {
        offerId: offer.id,
        keep: offer.revealed.slice(0, offer.keep).map((c) => c.id),
      } as never),
    );
    expect(run(t).deck.offer).toBeNull();
    ok(t, intent("ScoreRun"), "system");
  });
});

describe("E-36 overdue question, then the hider plays Move", () => {
  test("the clock stays paused, the deadline stays frozen and the answer is late", () => {
    const t = toSeeking({ move: 2, tb_2_3_5: 8 });
    const move = drawUntil(t, "move");
    ask(t);
    t.sim.advance(minutes(6));
    expect(run(t).questions.at(-1)!.status).toBe("overdue");
    const frozen = clockMinutes(t);
    ok(t, intent("PlayMove", { cardId: move } as never));
    expect(run(t).move).not.toBeNull();
    t.sim.advance(minutes(5));
    // Still inside the window: the overdue question holds the clock.
    expect(clockMinutes(t)).toBe(frozen);
    expect(run(t).questions.at(-1)!.status).toBe("overdue");
    answer(t);
    expect(run(t).questions.at(-1)!.outcome).toBe("answered_late");
    // A late answer yields no cards.
    expect(eventsOf(t, "QuestionRewardEarned")).toHaveLength(0);
  });
});

describe("E-57 a game day starts in a DST gap", () => {
  test("02:30 does not exist on 2026-03-29 in Zurich and resolves to 03:30", () => {
    const resolved = Temporal.ZonedDateTime.from(
      "2026-03-29T02:30:00[Europe/Zurich]",
      { disambiguation: "compatible" },
    );
    expect(resolved.toString()).toBe(
      "2026-03-29T03:30:00+02:00[Europe/Zurich]",
    );
    const day1End = Temporal.ZonedDateTime.from(
      "2026-03-28T22:00:00[Europe/Zurich]",
    );
    const schedule = [
      {
        index: 1,
        startsAt: Temporal.ZonedDateTime.from(
          "2026-03-28T09:00:00[Europe/Zurich]",
        ),
        endsAt: day1End,
      },
      {
        index: 2,
        startsAt: resolved,
        endsAt: Temporal.ZonedDateTime.from(
          "2026-03-29T20:00:00[Europe/Zurich]",
        ),
      },
    ];
    const clock = new FakeClock(Temporal.Instant.from("2026-03-28T08:30:00Z"));
    expect(scheduleProblem(schedule, clock.now())).toBeNull();
    const sim = new Simulation(
      gameMachine,
      initialGameState({
        roster,
        timeZone: ZONE,
        schedule,
        hardOutAt: null,
        hardOutRunPolicy: "score_as_found",
      }),
      clock,
      "game-dst" as Id<"Game">,
    );
    const r = sim.submit({
      type: "StartGame",
      intentId: "start",
      payload: { hidingOrder: [A, B, C], rngSeedCommitment: "c" },
    }, HOST);
    expect(r.ok).toBe(true);
    // Day 1 ends at 22:00 CET, then the game rests until day 2 opens.
    sim.advanceTo(day1End.toInstant());
    expect(sim.state.dayStart).not.toBeNull();
    const check = sim.nextDeadline()!;
    expect(check.kind).toBe("game_day_start_check");
    // 03:30 CEST is 01:30 UTC.
    expect(check.at.toString()).toBe("2026-03-29T01:30:00Z");
    sim.advanceTo(check.at);
    expect(sim.state.dayStart!.opened).toBe(true);
  });
});

describe("E-58 a pause queued offline", () => {
  test("it takes effect at receipt, and the lost time is taken back by a correction both sides approve", () => {
    expect(mayQueueOffline("Pause")).toBe(true);
    const t = toSeeking();
    // The seeker tapped Pause now, but the phone had no signal for 3 minutes.
    t.sim.advance(minutes(3));
    const receipt = t.clock.now();
    ok(t, intent("Pause", { reason: "safety" }), B1);
    expect(eventsOf(t, "GamePaused").at(-1)!.at.equals(receipt)).toBe(true);
    // The hider clock counted the 3 minutes and stops only now.
    expect(clockMinutes(t)).toBe(3);
    t.sim.advance(minutes(10));
    expect(clockMinutes(t)).toBe(3);
    ok(t, intent("ApproveResume"), B1);
    ok(t, intent("ApproveResume"), HOST);
    ok(
      t,
      intent("ProposeCorrection", {
        change: { kind: "adjust_clock", runId: run(t).id, delta: minutes(-3) },
        reason: "pause tapped offline",
      } as never),
      B1,
    );
    const id = "correction-1";
    ok(t, intent("ApproveCorrection", { correctionId: id } as never), C1);
    ok(t, intent("ApproveCorrection", { correctionId: id } as never), HOST);
    expect(clockMinutes(t)).toBe(3);
    const applied = ok(
      t,
      intent("ApproveCorrection", { correctionId: id } as never),
      A2,
    );
    expect(applied).toContain("CorrectionApplied");
    expect(clockMinutes(t)).toBe(0);
  });
});
