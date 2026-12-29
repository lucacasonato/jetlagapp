import type {
  CorrectionRecord,
  DisputeRecord,
  PlayState,
  QuestionRecord,
  RunRecord,
} from "@jetlag/rules";
import { zTimeZone } from "@jetlag/time";
import type { OutboxRecord } from "@jetlag/client";
import { CLOSED_DRAFT } from "@jetlag/ui/corrections";
import { expect, test } from "vitest";
import {
  type CorrectionContext,
  correctionRefusal,
  deriveCorrections,
  deriveKinds,
  proposalIntent,
  waitingFor,
} from "./correction-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: "mbr_s",
  teams: [
    { id: "tem_h", name: "Reds", color: "red" },
    { id: "tem_s", name: "Blues", color: "blue" },
  ],
  members: [
    {
      membershipId: "mbr_h",
      displayName: "Hana",
      teamId: "tem_h",
      isHost: false,
    },
    {
      membershipId: "mbr_s",
      displayName: "Sam",
      teamId: "tem_s",
      isHost: true,
    },
  ],
  hidingOrder: ["tem_h", "tem_s"],
};

const T0 = Temporal.Instant.from("2026-06-01T10:00:00Z");
const resolve = (r: { key: string }) => r.key;

const question = (answer: string, provenance: "computed" | "human") =>
  ({
    id: "q1",
    catalogId: "radar.r1",
    customRadius: null,
    category: "radar",
    answer: {
      answer: { kind: answer },
      publicProvenance: provenance,
    },
  }) as unknown as QuestionRecord;

function stateWith(
  corrections: Partial<CorrectionRecord>[] = [],
  disputes: Partial<DisputeRecord>[] = [],
  questions: QuestionRecord[] = [],
): PlayState {
  const base = initialPlayStateOf(facts);
  const run = {
    id: "run_1",
    index: 0,
    hiderTeamId: "tem_h",
    questions,
    curses: { instances: [], casting: null, diceRolls: 0 },
    scoring: { awards: [] },
  } as unknown as RunRecord;
  return {
    ...base,
    runs: [run],
    corrections: {
      ...base.corrections,
      corrections: corrections.map((c, i) => ({
        id: `correction-${i + 1}`,
        kind: "adjust_clock",
        proposedBy: "mbr_h",
        proposedAt: T0,
        runId: "run_1",
        targetSeqs: [],
        replacements: [{
          type: "ClockAdjusted",
          payload: { delta: Temporal.Duration.from({ minutes: 5 }) },
        }],
        reason: "late pause",
        approvalPolicy: "both_sides",
        scope: "public",
        approvals: ["mbr_h"],
        status: "proposed",
        closedAt: null,
        appliedVia: null,
        disputeId: null,
        ...c,
      })) as unknown as CorrectionRecord[],
      disputes: disputes.map((d, i) => ({
        id: `dispute-${i + 1}`,
        subject: { kind: "question", id: "q1" },
        runId: "run_1",
        openedBy: "mbr_s",
        openedAt: T0,
        evidenceSeqs: [],
        pauseRequested: false,
        status: "open",
        resolution: null,
        ...d,
      })) as unknown as DisputeRecord[],
    },
  };
}

function context(patch: Partial<CorrectionContext> = {}): CorrectionContext {
  return {
    viewer: "mbr_s",
    facts,
    now: T0,
    resolve,
    records: [],
    overrides: new Map(),
    ...patch,
  };
}

test("a request the other side made waits for the viewer, with its progress", () => {
  const view = deriveCorrections(stateWith([{}]), context());
  const [request] = view.requests;
  expect(view.waiting).toBe(1);
  expect(request).toMatchObject({
    id: "correction-1",
    kind: "adjust_clock",
    status: "proposed",
    approved: false,
    mine: false,
    canApprove: true,
    canReject: true,
  });
  expect(request!.lines).toEqual([
    { side: "hider", have: 1, need: 1 },
    { side: "seekers", have: 0, need: 1 },
  ]);
  expect(request!.changes).toHaveLength(1);
});

test("the viewer's own request cannot be approved again, only withdrawn", () => {
  const view = deriveCorrections(
    stateWith([{
      proposedBy: "mbr_s" as never,
      approvals: ["mbr_s"] as never,
    }]),
    context(),
  );
  const [request] = view.requests;
  expect(request).toMatchObject({
    mine: true,
    approved: true,
    canApprove: false,
    canReject: true,
  });
  expect(view.waiting).toBe(0);
});

test("the host's override opens five minutes after the request", () => {
  const state = stateWith([{}]);
  const early = deriveCorrections(
    state,
    context({ now: T0.add({ minutes: 4 }) }),
  );
  expect(early.requests[0]!.override).toEqual({
    at: T0.add({ minutes: 5 }),
    open: false,
  });
  const late = deriveCorrections(
    state,
    context({ now: T0.add({ minutes: 5 }) }),
  );
  expect(late.requests[0]!.override?.open).toBe(true);
  // Only the host has one.
  const player = deriveCorrections(
    state,
    context({ viewer: "mbr_h", now: T0.add({ minutes: 9 }) }),
  );
  expect(player.requests[0]!.override).toBeUndefined();
});

test("open requests come first, closed ones newest first, with how they were applied", () => {
  const view = deriveCorrections(
    stateWith([
      { status: "applied", appliedVia: "host" },
      { status: "proposed" },
      { status: "rejected" },
    ]),
    context(),
  );
  expect(view.requests.map((r) => [r.id, r.status, r.via])).toEqual([
    ["correction-2", "proposed", null],
    ["correction-3", "rejected", null],
    ["correction-1", "applied", "host"],
  ]);
});

test("a refused or waiting approval shows on its request", () => {
  const records = [
    {
      requestId: "r1",
      type: "ApproveCorrection",
      subject: "correction-1",
      status: "queued",
    },
  ] as unknown as OutboxRecord[];
  const waiting = deriveCorrections(stateWith([{}]), context({ records }));
  expect(waiting.requests[0]!.sending).toBe(true);
  const refused = deriveCorrections(
    stateWith([{}]),
    context({
      records: [{
        requestId: "r2",
        type: "RejectCorrection",
        subject: "correction-1",
        status: "rejected",
        problem: {
          code: "game.rule_violation",
          params: { rule: "error.correction_closed" },
        },
      }] as unknown as OutboxRecord[],
    }),
  );
  expect(refused.requests[0]!.refused).toEqual({
    key: "game.corrections.refused.settled",
  });
});

test("what the viewer asked that the server has not taken shows above the list", () => {
  const view = deriveCorrections(
    stateWith(),
    context({
      records: [
        {
          requestId: "p1",
          type: "ProposeCorrection",
          subject: "proposal",
          status: "sending",
        },
        {
          requestId: "p2",
          type: "OpenDispute",
          subject: "dispute:question:q1",
          status: "rejected",
          problem: {
            code: "game.rule_violation",
            params: { rule: "error.dispute_already_open" },
          },
        },
        {
          requestId: "p3",
          type: "ProposeCorrection",
          subject: "proposal",
          status: "delivered",
        },
      ] as unknown as OutboxRecord[],
    }),
  );
  expect(view.pending).toEqual([
    { id: "p1", kind: "proposal", waiting: true, refused: undefined },
    {
      id: "p2",
      kind: "dispute",
      waiting: false,
      refused: { key: "game.corrections.refused.disputeOpen" },
    },
  ]);
});

test("a dispute is named by its subject and can be withdrawn by whoever opened it", () => {
  const state = stateWith([], [{}], [question("yes", "human")]);
  const mine = deriveCorrections(state, context()).disputes[0]!;
  expect(mine).toMatchObject({
    status: "open",
    canPropose: true,
    canWithdraw: true,
  });
  const theirs = deriveCorrections(state, context({ viewer: "mbr_h" }))
    .disputes[0]!;
  expect(theirs).toMatchObject({ canPropose: true, canWithdraw: false });
  const settled = deriveCorrections(
    stateWith([], [{ status: "resolved_overturned" }], [
      question("yes", "human"),
    ]),
    context(),
  ).disputes[0]!;
  expect(settled).toMatchObject({ status: "overturned", canPropose: false });
});

test("the Game tab counts the requests that wait for the viewer", () => {
  const state = stateWith([{}, { approvals: ["mbr_h", "mbr_s"] as never }, {
    status: "applied",
  }]);
  expect(waitingFor(state, facts, "mbr_s")).toBe(1);
  // The proposer already agreed.
  expect(waitingFor(state, facts, "mbr_h")).toBe(0);
  expect(waitingFor(state, facts, "mbr_x")).toBe(0);
});

test("only plain answers can be fixed, to another answer the question allows", () => {
  const state = stateWith([], [], [question("yes", "human")]);
  const kinds = deriveKinds(state, facts, resolve);
  const fix = kinds.find((k) => k.id === "fix_answer")!;
  expect(fix.targets).toHaveLength(1);
  expect(fix.targets[0]!.choices?.map((c) => c.id)).toEqual(["no"]);
  expect(fix.targets[0]!.computed).toBe(false);
  // A computed answer asks why the data was wrong first, and needs both sides.
  const computed = deriveKinds(
    stateWith([], [], [question("yes", "computed")]),
    facts,
    resolve,
  )
    .find((k) => k.id === "fix_answer")!;
  expect(computed.targets[0]!.computed).toBe(true);
  expect(computed.targets[0]!.approval).toEqual({
    key: "game.corrections.approval.both",
  });
  // A photo answer is not fixed in the app.
  const photo = deriveKinds(
    stateWith([], [], [question("photo", "human")]),
    facts,
    resolve,
  )
    .find((k) => k.id === "fix_answer")!;
  expect(photo.targets).toEqual([]);
  // The clock can always be adjusted: a run is a target.
  expect(kinds.find((k) => k.id === "adjust_clock")!.targets.map((t) => t.id))
    .toEqual(["run_1"]);
});

test("the sheet's choices become the intent the rules take", () => {
  const state = stateWith([], [], [question("yes", "computed")]);
  const draft = { ...CLOSED_DRAFT, open: true, reason: " Late pause. " };

  expect(proposalIntent(state, draft)).toBeUndefined();

  expect(proposalIntent(state, {
    ...draft,
    kind: "fix_answer",
    target: "q1",
    choice: "no",
    wrongInput: true,
    dispute: "dispute-1",
  })).toEqual({
    type: "ProposeCorrection",
    subject: "proposal",
    payload: {
      change: {
        kind: "fix_answer",
        questionId: "q1",
        answer: { kind: "no" },
        wrongInputFix: true,
      },
      reason: "Late pause.",
      disputeId: "dispute-1",
    },
  });

  // Time goes over the wire as a duration, signed.
  expect(proposalIntent(state, {
    ...draft,
    kind: "adjust_clock",
    target: "run_1",
    direction: "debit",
    minutes: 7,
  })).toMatchObject({
    payload: {
      change: {
        kind: "adjust_clock",
        runId: "run_1",
        delta: { $duration: "-PT7M" },
      },
    },
  });

  expect(proposalIntent(state, {
    ...draft,
    kind: "revoke_award",
    target: "run_1|award_1",
  })).toMatchObject({
    payload: {
      change: {
        kind: "adjust_bonus",
        runId: "run_1",
        op: { type: "revoke", awardId: "award_1" },
      },
    },
  });

  // A fix with no new answer is not finished.
  expect(proposalIntent(state, { ...draft, kind: "fix_answer", target: "q1" }))
    .toBeUndefined();
});

test("the rules' refusals have words of their own, and a plain one for the rest", () => {
  expect(correctionRefusal("error.not_hider_team")).toEqual({
    key: "game.corrections.refused.hiderOnly",
  });
  expect(correctionRefusal("error.host_override_too_early")).toEqual({
    key: "game.corrections.refused.override",
  });
  expect(correctionRefusal("error.something_new")).toEqual({
    key: "game.corrections.refused.generic",
  });
});

test("an answer fix is one line: the question, the answer it was and the one it becomes", () => {
  const fix = (status: "proposed" | "applied") =>
    stateWith(
      [{
        kind: "fix_answer",
        status,
        replacements: [{
          type: "QuestionAnswered",
          payload: { questionId: "q1", answer: { kind: "no" } },
        }],
      } as never],
      [],
      [question("yes", "human")],
    );
  const [waiting] = deriveCorrections(fix("proposed"), context()).requests;
  expect(waiting!.changes).toEqual([{
    key: "game.corrections.change.answerDiff",
    params: {
      question: "question.category.radar.template",
      from: "ask.answer.yes",
      to: "ask.answer.no",
    },
  }]);
  const [done] = deriveCorrections(fix("applied"), context()).requests;
  expect(done!.changes[0]).toMatchObject({
    key: "game.corrections.change.answerTo",
  });
});

test("a player with no name yet is still somebody", () => {
  const named = {
    ...facts,
    members: facts.members.map((m) => ({ ...m, displayName: "" })),
  };
  const [request] =
    deriveCorrections(stateWith([{}]), context({ facts: named })).requests;
  expect(request!.by).toEqual({ key: "feed.system.someone" });
});
