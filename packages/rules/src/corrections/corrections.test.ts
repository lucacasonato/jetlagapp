// Corrections as replacing events, with approval, re-scoring and the audit
// trail (01 §8.3, §7.2, RULES-13).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import { standingsOf } from "../run/cards.ts";
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";
import type { CorrectionChange, CorrectionId } from "./state.ts";
import {
  A2,
  B1,
  C1,
  code,
  eventsOf,
  HOST,
  intent,
  ok,
  run,
  runAt,
  SPEC,
  type T,
  toSeeking,
} from "./scenario.ts";

const propose = (
  t: T,
  change: CorrectionChange,
  actor: string,
  extra: Record<string, unknown> = {},
) =>
  ok(
    t,
    intent("ProposeCorrection", { change, reason: "fix", ...extra } as never),
    actor,
  );
const approve = (t: T, id: string, actor: string) =>
  ok(t, intent("ApproveCorrection", { correctionId: id } as never), actor);
const ledger = (t: T) => t.sim.state.corrections;
const status = (t: T, id: string) =>
  ledger(t).corrections.find((c) => c.id === id)!.status;
const C1_ID = "correction-1" as CorrectionId;

function ask(t: T, catalogId = "radar.r1") {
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
  return run(t).questions.at(-1)!.id;
}
const answerComputed = (t: T, questionId: string) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId,
      how: "computed",
      answerFix: fixAt(t.clock.now(), HIDER),
    } as never),
  );
const answerAsserted = (t: T, questionId: string) =>
  ok(
    t,
    intent("SendAnswer", {
      questionId,
      how: "asserted",
      answer: { kind: "yes" },
      serverAnchorFix: null,
    } as never),
  );
const fixAnswer = (questionId: string, wrongInputFix?: boolean) =>
  ({
    kind: "fix_answer",
    questionId,
    answer: { kind: "no" },
    ...(wrongInputFix === undefined ? {} : { wrongInputFix }),
  }) as CorrectionChange;

describe("fixing an answer", () => {
  test("a computed answer needs a wrong input fix and both sides", () => {
    const t = toSeeking();
    const q = ask(t);
    answerComputed(t, q);
    const sent = run(t).questions[0]!.answer!.answer;
    expect(sent).toEqual({ kind: "yes" });
    expect(
      code(
        t,
        intent("ProposeCorrection", {
          change: fixAnswer(q),
          reason: "the map is wrong",
        } as never),
        A2,
      ),
    ).toBe("error.correction_needs_wrong_input");

    expect(propose(t, fixAnswer(q, true), A2)).toEqual(["CorrectionProposed"]);
    const c = ledger(t).corrections[0]!;
    expect(c).toMatchObject({
      kind: "fix_answer",
      approvalPolicy: "both_sides",
      approvals: [A2],
      status: "proposed",
    });
    // Nothing changes until it is approved.
    expect(run(t).questions[0]!.answer!.answer).toEqual({ kind: "yes" });

    // The hider team needs a majority (HOST and A2), the seekers 2 of 3.
    expect(approve(t, C1_ID, HOST)).toEqual(["CorrectionApproved"]);
    expect(approve(t, C1_ID, B1)).toEqual(["CorrectionApproved"]);
    expect(status(t, C1_ID)).toBe("proposed");
    expect(approve(t, C1_ID, C1)).toEqual([
      "CorrectionApproved",
      "CorrectionApplied",
    ]);
    expect(status(t, C1_ID)).toBe("applied");
    expect(run(t).questions[0]!.answer!.answer).toEqual({ kind: "no" });
    // The sent answer is now a human one, not "computed".
    expect(run(t).questions[0]!.answer!.provenance).toBe("human");
  });

  test("the log only grows: the original answer stays, marked superseded", () => {
    const t = toSeeking();
    const q = ask(t);
    answerComputed(t, q);
    const original = eventsOf(t, "QuestionAnswered")[0]!;
    const before = t.sim.events.length;
    propose(t, fixAnswer(q, true), A2);
    approve(t, C1_ID, HOST);
    approve(t, C1_ID, B1);
    approve(t, C1_ID, C1);
    expect(t.sim.events.length).toBeGreaterThan(before);
    expect(eventsOf(t, "QuestionAnswered")).toEqual([original]);
    expect(ledger(t).superseded[String(original.seq)]).toBe(C1_ID);
    expect(original.payload.answer).toEqual({ kind: "yes" });
  });

  test("an asserted answer needs the hider team and one seeker", () => {
    const t = toSeeking();
    const q = ask(t);
    answerAsserted(t, q);
    propose(t, fixAnswer(q), B1);
    expect(ledger(t).corrections[0]).toMatchObject({
      approvalPolicy: "hider_team",
      approvals: [B1],
    });
    approve(t, C1_ID, HOST);
    // One seeker (the proposer) is enough, but both hiders must agree.
    expect(status(t, C1_ID)).toBe("proposed");
    approve(t, C1_ID, A2);
    expect(status(t, C1_ID)).toBe("applied");
    expect(run(t).questions[0]!.answer!.answer).toEqual({ kind: "no" });
    expect(run(t).questions[0]!.answer!.provenance).toBe(
      "asserted_location_unavailable",
    );
  });

  test("approving twice, spectators and unknown ids are refused", () => {
    const t = toSeeking();
    const q = ask(t);
    answerAsserted(t, q);
    propose(t, fixAnswer(q), B1);
    expect(
      code(
        t,
        intent("ApproveCorrection", { correctionId: C1_ID } as never),
        B1,
      ),
    )
      .toBe("error.already_approved");
    expect(
      code(
        t,
        intent("ApproveCorrection", { correctionId: C1_ID } as never),
        SPEC,
      ),
    )
      .toBe("error.not_a_player");
    expect(
      code(
        t,
        intent("ApproveCorrection", { correctionId: "nope" } as never),
        A2,
      ),
    ).toBe("error.unknown_correction");
    expect(
      code(
        t,
        intent(
          "ProposeCorrection",
          { change: fixAnswer(q), reason: "x" } as never,
        ),
        SPEC,
      ),
    ).toBe("error.not_a_player");
    expect(
      code(
        t,
        intent(
          "ProposeCorrection",
          { change: fixAnswer(q), reason: " " } as never,
        ),
        B1,
      ),
    ).toBe("error.correction_reason_invalid");
  });

  test("a rejection closes it and changes nothing", () => {
    const t = toSeeking();
    const q = ask(t);
    answerAsserted(t, q);
    propose(t, fixAnswer(q), B1);
    expect(
      ok(t, intent("RejectCorrection", { correctionId: C1_ID } as never), A2),
    )
      .toEqual(["CorrectionRejected"]);
    expect(status(t, C1_ID)).toBe("rejected");
    expect(
      code(
        t,
        intent("ApproveCorrection", { correctionId: C1_ID } as never),
        HOST,
      ),
    )
      .toBe("error.correction_closed");
    expect(run(t).questions[0]!.answer!.answer).toEqual({ kind: "yes" });
  });

  test("the host breaks a deadlock after PT5M, and the event says so", () => {
    const t = toSeeking();
    const q = ask(t);
    answerAsserted(t, q);
    propose(t, fixAnswer(q), B1);
    const force = (confirmed = true) =>
      intent("ForceCorrection", { correctionId: C1_ID, confirmed } as never);
    expect(code(t, force(), HOST)).toBe("error.host_override_too_early");
    t.sim.advance(minutes(5));
    expect(code(t, force(), A2)).toBe("error.not_host");
    expect(code(t, force(false), HOST)).toBe("error.confirmation_required");
    expect(ok(t, force(), HOST)).toEqual([
      "CorrectionApproved",
      "CorrectionApplied",
    ]);
    expect(eventsOf(t, "CorrectionApplied")[0]!.payload.via).toBe("host");
    expect(ledger(t).corrections[0]!.appliedVia).toBe("host");
    expect(run(t).questions[0]!.answer!.answer).toEqual({ kind: "no" });
  });

  test("a second correction of the same answer expires the first", () => {
    const t = toSeeking();
    const q = ask(t);
    answerAsserted(t, q);
    propose(t, fixAnswer(q), B1);
    propose(t, { ...fixAnswer(q), answer: { kind: "yes" } } as never, C1);
    const events = approve(t, "correction-2", HOST);
    expect(events).toEqual(["CorrectionApproved"]);
    expect(approve(t, "correction-2", A2)).toEqual([
      "CorrectionApproved",
      "CorrectionApplied",
      "CorrectionExpired",
    ]);
    expect(status(t, "correction-1")).toBe("expired");
    expect(status(t, "correction-2")).toBe("applied");
  });
});

describe("a clock correction re-scores the run", () => {
  /** Run 1 found at once and scored; run 2 has begun. */
  function scored() {
    const t = toSeeking();
    t.sim.advance(minutes(20));
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), A2);
    ok(t, intent("ScoreRun"), "system");
    return t;
  }
  const total = (t: T) =>
    runAt(t, 0).scoring.score!.total.total({ unit: "minute" });

  test("both sides approve; the score and the standings follow", () => {
    const t = scored();
    expect(runAt(t, 0).phase).toBe("scored");
    expect(total(t)).toBe(20);
    expect(standingsOf(t.sim.state).teams[0]!.teamId).toBe("A");
    const runId = runAt(t, 0).id;
    propose(t, { kind: "adjust_clock", runId, delta: minutes(10) }, B1);
    expect(ledger(t).corrections[0]).toMatchObject({
      approvalPolicy: "both_sides",
      targetSeqs: [],
    });
    expect(total(t)).toBe(20);
    approve(t, C1_ID, C1);
    approve(t, C1_ID, HOST);
    // Run 1's hider team (A) still has to agree: HOST and A2.
    expect(status(t, C1_ID)).toBe("proposed");
    expect(approve(t, C1_ID, A2)).toEqual([
      "CorrectionApproved",
      "CorrectionApplied",
      "RunScored",
    ]);
    expect(total(t)).toBe(30);
    expect(runAt(t, 0).scoring.scoreVersion).toBe(2);
    expect(runAt(t, 0).scoring.score!.finalizedAt).toBeNull();
    const scores = eventsOf(t, "RunScored");
    expect(scores.map((e) => e.payload.version)).toEqual([1, 2]);
    // The first score is still in the log.
    expect(scores[0]!.payload.score.total.total({ unit: "minute" })).toBe(20);
    expect(
      standingsOf(t.sim.state).teams.find((s) => s.teamId === "A")!.best
        .total({ unit: "minute" }),
    ).toBe(30);
  });

  test("a debit lowers the score and never below zero", () => {
    const t = scored();
    const runId = runAt(t, 0).id;
    propose(t, { kind: "adjust_clock", runId, delta: minutes(-25) }, B1);
    approve(t, C1_ID, C1);
    approve(t, C1_ID, HOST);
    approve(t, C1_ID, A2);
    expect(total(t)).toBe(0);
  });

  test("re-scoring is idempotent and skips runs that did not change", () => {
    const t = scored();
    expect(ok(t, intent("RescoreRuns"), "system")).toEqual([]);
    expect(code(t, intent("RescoreRuns"), HOST)).toBe("error.system_only");
  });

  test("two corrections stack and each scores again", () => {
    const t = scored();
    const runId = runAt(t, 0).id;
    for (const n of [1, 2]) {
      propose(t, { kind: "adjust_clock", runId, delta: minutes(5) }, B1);
      approve(t, `correction-${n}`, C1);
      approve(t, `correction-${n}`, HOST);
      approve(t, `correction-${n}`, A2);
    }
    expect(total(t)).toBe(30);
    expect(runAt(t, 0).scoring.scoreVersion).toBe(3);
  });

  test("revoking a bonus award takes it off the score", () => {
    const t = toSeeking();
    ok(
      t,
      intent("AwardBonus", {
        source: { kind: "curse_penalty", defId: "curse_egg_partner" },
        amount: minutes(7),
      } as never),
      "system",
    );
    t.sim.advance(minutes(20));
    ok(t, intent("ClaimFound"), B1);
    ok(t, intent("ConfirmFound"), A2);
    ok(t, intent("ScoreRun"), "system");
    expect(total(t)).toBe(27);
    const award = eventsOf(t, "BonusAwarded")[0]!;
    propose(t, {
      kind: "adjust_bonus",
      runId: runAt(t, 0).id,
      op: { type: "revoke", awardId: award.payload.awardId },
    }, B1);
    expect(ledger(t).corrections[0]!.targetSeqs).toEqual([award.seq]);
    approve(t, C1_ID, C1);
    approve(t, C1_ID, HOST);
    approve(t, C1_ID, A2);
    expect(total(t)).toBe(20);
    expect(runAt(t, 0).scoring.awards).toEqual([]);
  });

  test("an award can be added the same way", () => {
    const t = scored();
    propose(t, {
      kind: "adjust_bonus",
      runId: runAt(t, 0).id,
      op: {
        type: "award",
        source: { kind: "time_trap" },
        amount: minutes(12),
      },
    }, B1);
    approve(t, C1_ID, C1);
    approve(t, C1_ID, HOST);
    approve(t, C1_ID, A2);
    expect(total(t)).toBe(32);
    expect(
      code(
        t,
        intent("ProposeCorrection", {
          change: {
            kind: "adjust_bonus",
            runId: runAt(t, 0).id,
            op: {
              type: "award",
              source: { kind: "seventh_seal" },
              amount: minutes(1),
            },
          },
          reason: "x",
        } as never),
        B1,
      ),
    ).toBe("error.correction_award_invalid");
  });
});
