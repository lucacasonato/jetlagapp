// Disputes (01 §8.5), the re-fold and the audit log (01 §8.3, RULES-13).
import { minutes } from "@jetlag/time";
import { describe, expect, test } from "vitest";
import type { DomainEvent, Id } from "../harness.ts";
import { fixAt, HIDER, NEAR } from "../questions/scenario.ts";
import { NO_REVEALS, type Viewer } from "../visibility.ts";
import { answerAudit, auditLog } from "./audit.ts";
import { effectiveEvents } from "./refold.ts";
import type { CorrectionChange, DisputeStatus } from "./state.ts";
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
  type T,
  toSeeking,
} from "./scenario.ts";

const disputes = (t: T) => t.sim.state.corrections.disputes;
const open = (t: T, subject: unknown, actor: string, extra = {}) =>
  ok(t, intent("OpenDispute", { subject, ...extra } as never), actor);

function answered(t: T) {
  ok(
    t,
    intent("AskQuestion", {
      catalogId: "radar.r1",
      askFix: fixAt(t.clock.now(), NEAR),
      manualPin: false,
      hiderFix: fixAt(t.clock.now(), HIDER),
    } as never),
    B1,
  );
  const questionId = run(t).questions.at(-1)!.id;
  ok(
    t,
    intent("SendAnswer", {
      questionId,
      how: "asserted",
      answer: { kind: "yes" },
      serverAnchorFix: null,
    } as never),
  );
  return questionId;
}

const fix = (questionId: string): CorrectionChange => ({
  kind: "fix_answer",
  questionId: questionId as never,
  answer: { kind: "no" },
});

describe("opening a dispute", () => {
  test("any player disputes a question; it pauses nothing by default", () => {
    const t = toSeeking();
    const q = answered(t);
    expect(open(t, { kind: "question", id: q }, C1, { evidenceSeqs: [3] }))
      .toEqual(["DisputeOpened"]);
    expect(disputes(t)[0]).toMatchObject({
      status: "open",
      subject: { kind: "question", id: q },
      openedBy: C1,
      evidenceSeqs: [3],
      pauseRequested: false,
    });
    expect(t.sim.state.game.pauses).toHaveLength(0);
  });

  test("the opener may ask for a pause", () => {
    const t = toSeeking();
    const q = answered(t);
    const events = open(t, { kind: "question", id: q }, C1, {
      requestPause: true,
    });
    expect(events).toContain("GamePaused");
    expect(t.sim.state.game.pauses).toHaveLength(1);
    expect(disputes(t)[0]!.pauseRequested).toBe(true);
  });

  test("an unknown subject, a second open one and spectators are refused", () => {
    const t = toSeeking();
    const q = answered(t);
    expect(
      code(
        t,
        intent(
          "OpenDispute",
          { subject: { kind: "question", id: "q9" } } as never,
        ),
        C1,
      ),
    ).toBe("error.unknown_subject");
    open(t, { kind: "question", id: q }, C1);
    expect(
      code(
        t,
        intent(
          "OpenDispute",
          { subject: { kind: "question", id: q } } as never,
        ),
        B1,
      ),
    ).toBe("error.dispute_already_open");
    expect(
      code(
        t,
        intent("OpenDispute", { subject: { kind: "other", id: "x" } } as never),
        "spec",
      ),
    ).toBe("error.not_a_player");
  });

  test("only the opener withdraws", () => {
    const t = toSeeking();
    const q = answered(t);
    open(t, { kind: "question", id: q }, C1);
    const withdraw = intent(
      "WithdrawDispute",
      { disputeId: "dispute-1" } as never,
    );
    expect(code(t, withdraw, B1)).toBe("error.not_dispute_opener");
    expect(ok(t, withdraw, C1)).toEqual(["DisputeResolved"]);
    expect(disputes(t)[0]!.status).toBe("withdrawn");
    expect(code(t, withdraw, C1)).toBe("error.dispute_closed");
  });

  test("a found claim that is disputed leaves a record", () => {
    const t = toSeeking();
    ok(t, intent("ClaimFound"), B1);
    expect(ok(t, intent("DisputeFound"), A2)).toEqual([
      "HiderFoundDisputed",
      "DisputeOpened",
      "DisputeResolved",
    ]);
    expect(disputes(t)[0]).toMatchObject({
      status: "resolved_overturned",
      subject: { kind: "found", id: run(t).id },
      openedBy: A2,
      resolution: null,
    });
  });
});

describe("how a dispute ends", () => {
  function disputed() {
    const t = toSeeking();
    const q = answered(t);
    open(t, { kind: "question", id: q }, C1);
    return { t, q };
  }
  const status = (t: T): DisputeStatus => disputes(t)[0]!.status;

  test("an applied correction overturns it", () => {
    const { t, q } = disputed();
    ok(
      t,
      intent("ProposeCorrection", {
        change: fix(q),
        reason: "wrong",
        disputeId: "dispute-1",
      } as never),
      C1,
    );
    expect(status(t)).toBe("open");
    ok(
      t,
      intent("ApproveCorrection", { correctionId: "correction-1" } as never),
      HOST,
    );
    const events = ok(
      t,
      intent("ApproveCorrection", { correctionId: "correction-1" } as never),
      A2,
    );
    expect(events).toEqual([
      "CorrectionApproved",
      "CorrectionApplied",
      "DisputeResolved",
    ]);
    expect(status(t)).toBe("resolved_overturned");
    expect(disputes(t)[0]!.resolution).toBe("correction-1");
  });

  test("the other side rejecting the correction upholds the original", () => {
    const { t, q } = disputed();
    ok(
      t,
      intent("ProposeCorrection", {
        change: fix(q),
        reason: "wrong",
        disputeId: "dispute-1",
      } as never),
      C1,
    );
    expect(
      ok(
        t,
        intent("RejectCorrection", { correctionId: "correction-1" } as never),
        HOST,
      ),
    ).toEqual(["CorrectionRejected", "DisputeResolved"]);
    expect(status(t)).toBe("resolved_upheld");
  });

  test("the proposer withdrawing the correction leaves the dispute open", () => {
    const { t, q } = disputed();
    ok(
      t,
      intent("ProposeCorrection", {
        change: fix(q),
        reason: "wrong",
        disputeId: "dispute-1",
      } as never),
      C1,
    );
    ok(
      t,
      intent("RejectCorrection", { correctionId: "correction-1" } as never),
      C1,
    );
    expect(status(t)).toBe("open");
  });

  test("a closed dispute takes no more corrections", () => {
    const { t, q } = disputed();
    ok(t, intent("WithdrawDispute", { disputeId: "dispute-1" } as never), C1);
    expect(
      code(
        t,
        intent("ProposeCorrection", {
          change: fix(q),
          reason: "wrong",
          disputeId: "dispute-1",
        } as never),
        C1,
      ),
    ).toBe("error.dispute_closed");
  });

  test("corrections work while the game is paused", () => {
    const { t, q } = disputed();
    ok(t, intent("Pause", { reason: "safety" } as never), B1);
    ok(
      t,
      intent("ProposeCorrection", { change: fix(q), reason: "wrong" } as never),
      C1,
    );
    expect(t.sim.state.corrections.corrections).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe("effectiveEvents", () => {
  const at = (n: number) => Temporal.Instant.fromEpochMilliseconds(n * 1000);
  const ev = (
    seq: number,
    type: string,
    payload: unknown = {},
  ): DomainEvent => ({
    seq,
    gameId: "g" as Id<"Game">,
    type,
    at: at(seq),
    actor: "system",
    payload,
    visibility: "public",
  });
  const proposed = (id: string, replacements: unknown[]) =>
    ev(10, "CorrectionProposed", {
      correctionId: id,
      proposedBy: "ada",
      replacements,
    });
  const applied = (id: string, targetSeqs: number[], seq = 11) => ({
    ...ev(seq, "CorrectionApplied", { correctionId: id, targetSeqs }),
  });

  test("without corrections the stream is unchanged", () => {
    const events = [ev(1, "A"), ev(2, "B")];
    expect(effectiveEvents(events)).toEqual(events);
  });

  test("replacements stand where the first target stood, at its time", () => {
    const events = [
      ev(1, "A"),
      ev(2, "Old"),
      ev(3, "B"),
      ev(4, "Old2"),
      ev(5, "C"),
      proposed("c1", [{
        type: "New",
        payload: { n: 1 },
        visibility: "public",
      }]),
      applied("c1", [2, 4]),
    ];
    const out = effectiveEvents(events);
    expect(out.map((e) => e.type)).toEqual([
      "A",
      "New",
      "B",
      "C",
      "CorrectionProposed",
      "CorrectionApplied",
    ]);
    const added = out[1]!;
    expect(added.at).toEqual(at(2));
    expect(added.payload).toEqual({ n: 1 });
    expect(added.actor).toBe("system");
  });

  test("a correction with no target inserts after its applied event", () => {
    const events = [
      ev(1, "A"),
      proposed("c1", [{ type: "New", payload: {}, visibility: "public" }]),
      applied("c1", [], 11),
      ev(12, "B"),
    ];
    expect(effectiveEvents(events).map((e) => e.type)).toEqual([
      "A",
      "CorrectionProposed",
      "CorrectionApplied",
      "New",
      "B",
    ]);
  });

  test("a proposal that was never applied changes nothing", () => {
    const events = [ev(1, "A"), proposed("c1", [{ type: "New", payload: {} }])];
    expect(effectiveEvents(events)).toEqual(events);
  });
});

// ---------------------------------------------------------------------------

describe("the audit log", () => {
  const SEEKERS: Viewer = { class: "seeker_side" };
  const HIDERS: Viewer = { class: "hider_team" };

  function corrected() {
    const t = toSeeking();
    const q = answered(t);
    ok(
      t,
      intent("ProposeCorrection", { change: fix(q), reason: "typo" } as never),
      B1,
    );
    ok(
      t,
      intent("ApproveCorrection", { correctionId: "correction-1" } as never),
      HOST,
    );
    ok(
      t,
      intent("ApproveCorrection", { correctionId: "correction-1" } as never),
      A2,
    );
    return { t, q };
  }

  test("lists every event, with the superseded one marked", () => {
    const { t } = corrected();
    const entries = auditLog(t.sim.events, SEEKERS);
    const answer = entries.find((e) => e.type === "QuestionAnswered")!;
    expect(answer.supersededBy).toBe("correction-1");
    expect(entries.map((e) => e.type)).toEqual(
      expect.arrayContaining([
        "QuestionAsked",
        "QuestionAnswered",
        "CorrectionProposed",
        "CorrectionApproved",
        "CorrectionApplied",
      ]),
    );
    // Entries keep the order of the log.
    const seqs = entries.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  });

  test("hider-private items stay hidden until the run is revealed", () => {
    const { t } = corrected();
    const seeker = auditLog(t.sim.events, SEEKERS);
    const hider = auditLog(t.sim.events, HIDERS);
    expect(seeker.some((e) => e.type === "AnswerComputed")).toBe(false);
    expect(seeker.some((e) => e.type === "HiderStationDeclared")).toBe(false);
    expect(hider.some((e) => e.type === "HiderStationDeclared")).toBe(true);
    const after = auditLog(t.sim.events, SEEKERS, {
      ...NO_REVEALS,
      revealedRuns: new Set([run(t).id]),
    });
    expect(after.some((e) => e.type === "HiderStationDeclared")).toBe(true);
  });

  test("shows how late an offline intent arrived", () => {
    const { t } = corrected();
    const proposal = eventsOf(t, "CorrectionProposed")[0]!;
    const entries = auditLog(t.sim.events, HIDERS, NO_REVEALS, {
      sentAt: (id) =>
        id === proposal.intentId ? proposal.at.subtract(minutes(7)) : undefined,
    });
    const entry = entries.find((e) => e.seq === proposal.seq)!;
    expect(entry.delivery?.delay.total({ unit: "minute" })).toBe(7);
    expect(entries.filter((e) => e.delivery !== null)).toHaveLength(1);
  });

  test("pairs the answer in force with its computation and provenance", () => {
    const { t, q } = corrected();
    const rows = answerAudit(auditLog(t.sim.events, HIDERS));
    const row = rows.find((r) => r.questionId === q)!;
    expect(row.sent).toMatchObject({ answer: { kind: "no" } });
    expect(row.provenance).toMatchObject({
      provenance: "asserted_location_unavailable",
    });
    // Seekers see the answer in force and nothing hider-private.
    const seekerRow = answerAudit(auditLog(t.sim.events, SEEKERS))
      .find((r) => r.questionId === q)!;
    expect(seekerRow.sent).toMatchObject({ answer: { kind: "no" } });
    expect(seekerRow.computations).toEqual([]);
    expect(seekerRow.provenance).toBeNull();
  });
});
