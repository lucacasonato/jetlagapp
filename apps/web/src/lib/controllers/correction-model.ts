// What the correction screens show, from the viewer's folded state (03 §5.13,
// 01 §8.3, §8.5), and the intents they send. The rules decide who must agree
// (`approvalProgress`) and what a correction replaces (`ProposeCorrection`);
// this only reads their records and words them. A correction of a hider-team
// fact reaches the other side as a bare notice, so it is not in their ledger
// and not here (the audit log has the notice).
import type { MsgRef } from "@jetlag/i18n";
import {
  activePlayers,
  approvalProgress,
  type CorrectionRecord,
  type DisputeRecord,
  type DisputeSubject,
  getQuestion,
  HOST_OVERRIDE_AFTER,
  type MembershipId,
  type PlayState,
  type QuestionRecord,
  type RunRecord,
} from "@jetlag/rules";
import type { IntentInput, OutboxRecord } from "@jetlag/client";
import { intentPayload } from "@jetlag/client";
import type {
  ApprovalLine,
  CorrectionsView,
  DisputeView,
  PendingView,
  ProposalDraft,
  ProposalKindId,
  ProposalKindOption,
  ProposalTarget,
  RequestView,
  TextContent,
} from "@jetlag/ui";
import { sentenceOf } from "../../views/sentence.ts";
import { ref } from "../screens.ts";
import { refOf } from "./questions-model.ts";
import type { RoomFacts } from "./room-facts.ts";
import { userText } from "./user-text.ts";

/** The answers a fix can set: the plain ones. */
const FIXABLE = [
  "yes",
  "no",
  "closer",
  "further",
  "hotter",
  "colder",
] as const;
type Fixable = (typeof FIXABLE)[number];
const isFixable = (kind: string): kind is Fixable =>
  (FIXABLE as readonly string[]).includes(kind);

export interface CorrectionContext {
  readonly viewer: string;
  readonly facts: RoomFacts;
  readonly now: Temporal.Instant;
  /** The words of a message, for the parts that go into a sentence. */
  readonly resolve: (ref: MsgRef) => string;
  readonly records: readonly OutboxRecord[];
  /** What the host's overrides (online only) are doing, by correction. */
  readonly overrides: ReadonlyMap<
    string,
    { sending: boolean; refused: MsgRef | undefined }
  >;
}

// -- who -----------------------------------------------------------------------

function nameOf(facts: RoomFacts, id: string | undefined): TextContent {
  const found = facts.members.find((m) => m.membershipId === id);
  // A player with no name yet is still somebody.
  return found === undefined || found.displayName.trim() === ""
    ? ref("feed.system.someone")
    : userText(found.displayName);
}

const isPlayer = (state: PlayState, viewer: string): boolean =>
  activePlayers(state.game).some((m) => m.id === viewer);

const isHost = (facts: RoomFacts, viewer: string): boolean =>
  facts.members.some((m) => m.membershipId === viewer && m.isHost);

// -- the words of a refusal ----------------------------------------------------

/** The words for a refusal of the correction rules. */
export function correctionRefusal(rule: string): MsgRef {
  switch (rule) {
    case "error.correction_needs_wrong_input":
      return ref("game.corrections.refused.needsWrongInput");
    case "error.correction_no_target":
    case "error.unknown_question":
    case "error.unknown_curse":
    case "error.unknown_run":
    case "error.answer_kind_invalid":
    case "error.correction_award_invalid":
      return ref("game.corrections.refused.noTarget");
    case "error.not_hider_team":
      return ref("game.corrections.refused.hiderOnly");
    case "error.correction_closed":
    case "error.already_approved":
    case "error.unknown_correction":
    case "error.dispute_closed":
    case "error.unknown_dispute":
      return ref("game.corrections.refused.settled");
    case "error.dispute_already_open":
      return ref("game.corrections.refused.disputeOpen");
    case "error.host_override_too_early":
    case "error.not_host":
      return ref("game.corrections.refused.override");
    case "error.game_paused":
      return ref("game.hand.reason.paused");
    default:
      return ref("game.corrections.refused.generic");
  }
}

export function ruleOfRecord(record: OutboxRecord): string {
  const rule = record.problem?.params["rule"];
  return typeof rule === "string" ? rule : (record.problem?.code ?? "");
}

const waiting = (r: OutboxRecord) =>
  r.status === "queued" || r.status === "sending" || r.status === "courier";

// -- what a question, a curse, a run and an award are called --------------------

const questionsOf = (state: PlayState): QuestionRecord[] =>
  state.runs.flatMap((r) => r.questions);

function questionLine(
  q: QuestionRecord,
  resolve: (ref: MsgRef) => string,
): MsgRef {
  return sentenceOf(resolve, refOf(getQuestion(q.catalogId), q.customRadius));
}

const curseName = (defId: string): MsgRef => ref(`card.${defId}.name`);

function runLine(run: RunRecord, facts: RoomFacts): MsgRef {
  const team = facts.teams.find((t) => t.id === run.hiderTeamId);
  return ref("game.corrections.target.run", {
    index: run.index + 1,
    team: team?.name ?? "",
  });
}

export function answerWords(kind: string): MsgRef {
  switch (kind) {
    case "yes":
      return ref("ask.answer.yes");
    case "no":
      return ref("ask.answer.no");
    case "closer":
      return ref("ask.answer.closer");
    case "further":
      return ref("ask.answer.further");
    case "hotter":
      return ref("ask.answer.hotter");
    case "colder":
      return ref("ask.answer.colder");
    case "photo":
      return ref("ask.answer.photo");
    case "null":
      return ref("ask.answer.null");
    default:
      return ref("ask.answer.cannotAnswer");
  }
}

function subjectLine(
  state: PlayState,
  subject: DisputeSubject,
  resolve: (ref: MsgRef) => string,
): TextContent {
  switch (subject.kind) {
    case "question": {
      const q = questionsOf(state).find((x) => x.id === subject.id);
      return q === undefined
        ? ref("game.corrections.subject.other")
        : questionLine(q, resolve);
    }
    case "curse_clear":
    case "curse_cost": {
      const curse = state.runs.flatMap((r) => r.curses.instances).find((c) =>
        c.id === subject.id
      );
      return curse === undefined ? ref("game.corrections.subject.other") : ref(
        subject.kind === "curse_clear"
          ? "game.corrections.subject.curseClear"
          : "game.corrections.subject.curseCost",
        { name: resolve(curseName(curse.defId)) },
      );
    }
    case "found":
      return ref("game.corrections.subject.found");
    case "award":
      return ref("game.corrections.subject.award");
    case "other":
      return ref("game.corrections.subject.other");
  }
}

// -- the requests --------------------------------------------------------------

/** The kind a request has in the app: a bonus is revoked or added. */
function uiKind(c: CorrectionRecord): ProposalKindId | undefined {
  switch (c.kind) {
    case "fix_answer":
    case "revert_curse_clear":
    case "adjust_clock":
      return c.kind;
    case "adjust_bonus":
      return c.targetSeqs.length > 0 ? "revoke_award" : "add_penalty";
    default:
      return undefined;
  }
}

function titleOf(c: CorrectionRecord): MsgRef {
  return ref(`game.corrections.kind.${uiKind(c) ?? c.kind}`);
}

const amountOf = (value: unknown): Temporal.Duration | undefined =>
  value instanceof Temporal.Duration ? value : undefined;

function changesOf(
  state: PlayState,
  c: CorrectionRecord,
  resolve: (ref: MsgRef) => string,
): TextContent[] {
  const first = c.replacements[0]?.payload as
    | Record<string, unknown>
    | undefined;
  switch (c.kind) {
    case "fix_answer": {
      const id = typeof first?.["questionId"] === "string"
        ? first["questionId"]
        : undefined;
      const q = questionsOf(state).find((x) => x.id === id);
      const answer = first?.["answer"] as { kind?: unknown } | undefined;
      if (q === undefined) return [];
      const question = resolve(questionLine(q, resolve));
      if (typeof answer?.kind !== "string") return [userText(question)];
      const to = resolve(answerWords(answer.kind));
      // Still waiting: the answer in force is the one being changed.
      const from = c.status === "proposed" && q.answer !== null
        ? resolve(answerWords(q.answer.answer.kind))
        : undefined;
      return [
        from === undefined
          ? ref("game.corrections.change.answerTo", { question, to })
          : ref("game.corrections.change.answerDiff", { question, from, to }),
      ];
    }
    case "revert_curse_clear": {
      const id = typeof first?.["curseId"] === "string"
        ? first["curseId"]
        : undefined;
      const curse = state.runs.flatMap((r) => r.curses.instances).find((x) =>
        x.id === id
      );
      return curse === undefined
        ? [ref("game.corrections.change.reopen.other")]
        : [ref("game.corrections.change.reopen", {
          name: resolve(curseName(curse.defId)),
        })];
    }
    case "adjust_clock": {
      const delta = amountOf(first?.["delta"]);
      if (delta === undefined) return [];
      return [
        delta.sign < 0
          ? ref("game.corrections.change.debit", { amount: delta.abs() })
          : ref("game.corrections.change.credit", { amount: delta }),
      ];
    }
    case "adjust_bonus": {
      if (c.targetSeqs.length > 0) {
        return [ref("game.corrections.change.revoke")];
      }
      const amount = amountOf(first?.["amount"]);
      return amount === undefined
        ? []
        : [ref("game.corrections.change.penalty", { amount })];
    }
    default:
      return [];
  }
}

function linesOf(state: PlayState, c: CorrectionRecord): ApprovalLine[] {
  if (c.approvalPolicy === "host") {
    return [{
      side: "host",
      have: approvalProgress(state, c).host ? 1 : 0,
      need: 1,
    }];
  }
  const p = approvalProgress(state, c);
  return [
    { side: "hider", have: p.hider.have, need: p.hider.need },
    { side: "seekers", have: p.seekers.have, need: p.seekers.need },
  ];
}

function requestOf(
  state: PlayState,
  c: CorrectionRecord,
  ctx: CorrectionContext,
): RequestView {
  const { viewer, facts, now, resolve } = ctx;
  const player = isPlayer(state, viewer);
  const open = c.status === "proposed";
  const approved = c.approvals.includes(viewer as MembershipId);
  const host = isHost(facts, viewer);
  const mine = records(ctx.records, c.id);
  const override = ctx.overrides.get(c.id);
  const failed = mine.findLast((r) => r.status === "rejected");
  const dispute = c.disputeId === null
    ? undefined
    : state.corrections.disputes.find((d) => d.id === c.disputeId);
  const overrideAt = c.proposedAt.add(HOST_OVERRIDE_AFTER);
  return {
    id: c.id,
    kind: uiKind(c),
    title: titleOf(c),
    changes: changesOf(state, c, resolve),
    reason: c.reason === "" ? undefined : userText(c.reason),
    by: nameOf(facts, c.proposedBy),
    at: c.proposedAt,
    status: c.status,
    via: c.appliedVia,
    lines: linesOf(state, c),
    approved,
    mine: c.proposedBy === viewer,
    canApprove: open && player && !approved &&
      (c.approvalPolicy !== "host" || host),
    canReject: open && player,
    override: open && host
      ? { at: overrideAt, open: Temporal.Instant.compare(now, overrideAt) >= 0 }
      : undefined,
    dispute: dispute === undefined
      ? undefined
      : subjectLine(state, dispute.subject, resolve),
    sending: mine.some(waiting) || override?.sending === true,
    refused: override?.refused ??
      (failed === undefined
        ? undefined
        : correctionRefusal(ruleOfRecord(failed))),
  };
}

/** The outbox records that act on one correction or dispute. */
function records(
  all: readonly OutboxRecord[],
  subject: string,
): OutboxRecord[] {
  return all.filter((r) => r.subject === subject);
}

// -- the disputes --------------------------------------------------------------

function disputeOf(
  state: PlayState,
  d: DisputeRecord,
  ctx: CorrectionContext,
): DisputeView {
  const mine = records(ctx.records, d.id);
  const failed = mine.findLast((r) => r.status === "rejected");
  const open = d.status === "open";
  return {
    id: d.id,
    subject: subjectLine(state, d.subject, ctx.resolve),
    by: nameOf(ctx.facts, d.openedBy),
    at: d.openedAt,
    status: d.status === "resolved_upheld"
      ? "upheld"
      : d.status === "resolved_overturned"
      ? "overturned"
      : d.status,
    paused: d.pauseRequested,
    canPropose: open && isPlayer(state, ctx.viewer),
    canWithdraw: open && d.openedBy === ctx.viewer,
    sending: mine.some(waiting),
    refused: failed === undefined
      ? undefined
      : correctionRefusal(ruleOfRecord(failed)),
  };
}

/** What the viewer sent that is on its way or was turned down. */
function pendingOf(all: readonly OutboxRecord[]): PendingView[] {
  return all.filter((r) =>
    (r.type === "ProposeCorrection" || r.type === "OpenDispute") &&
    (waiting(r) || r.status === "rejected")
  ).map((r) => ({
    id: r.requestId,
    kind: r.type === "ProposeCorrection"
      ? "proposal" as const
      : "dispute" as const,
    waiting: waiting(r),
    refused: r.status === "rejected"
      ? correctionRefusal(ruleOfRecord(r))
      : undefined,
  }));
}

/** The corrections and disputes the viewer can see, open ones first. */
export function deriveCorrections(
  state: PlayState,
  ctx: CorrectionContext,
): CorrectionsView {
  const all = state.corrections.corrections.map((c) =>
    requestOf(state, c, ctx)
  );
  const open = all.filter((r) => r.status === "proposed");
  const closed = all.filter((r) => r.status !== "proposed").reverse();
  const disputes = state.corrections.disputes.map((d) =>
    disputeOf(state, d, ctx)
  );
  return {
    requests: [...open, ...closed],
    disputes: [
      ...disputes.filter((d) => d.status === "open"),
      ...disputes.filter((d) => d.status !== "open").reverse(),
    ],
    pending: pendingOf(ctx.records),
    waiting: open.filter((r) => r.canApprove).length,
  };
}

/** How many requests wait for the viewer, for the Game tab's row. */
export function waitingFor(
  state: PlayState,
  facts: RoomFacts,
  viewer: string,
): number {
  if (!isPlayer(state, viewer)) return 0;
  const host = isHost(facts, viewer);
  return state.corrections.corrections.filter((c) =>
    c.status === "proposed" && !c.approvals.includes(viewer as MembershipId) &&
    (c.approvalPolicy !== "host" || host)
  ).length;
}

// -- what can be asked ------------------------------------------------------------

const APPROVAL = {
  hiderTeam: ref("game.corrections.approval.hiderTeam"),
  seekers: ref("game.corrections.approval.seekers"),
  both: ref("game.corrections.approval.both"),
} as const;

const SEP = "|";

function answerTargets(
  state: PlayState,
  resolve: (ref: MsgRef) => string,
): ProposalTarget[] {
  return questionsOf(state).filter((q) =>
    q.answer !== null && isFixable(q.answer.answer.kind)
  ).reverse().map((q) => {
    const answer = q.answer!;
    const def = getQuestion(q.catalogId);
    const computed = answer.publicProvenance === "computed";
    return {
      id: q.id,
      label: questionLine(q, resolve),
      detail: ref("game.corrections.target.answerWas", {
        answer: resolve(answerWords(answer.answer.kind)),
      }),
      computed,
      approval: computed ? APPROVAL.both : APPROVAL.hiderTeam,
      choices: (def.answerKinds as readonly string[]).filter((kind) =>
        isFixable(kind) && kind !== answer.answer.kind
      ).map((kind) => ({ id: kind, label: answerWords(kind) })),
    };
  }).filter((t) => (t.choices?.length ?? 0) > 0);
}

/** The kinds a player can ask for now, and what each can be asked about. */
export function deriveKinds(
  state: PlayState,
  facts: RoomFacts,
  resolve: (ref: MsgRef) => string,
): ProposalKindOption[] {
  const curses = state.runs.flatMap((run) =>
    run.curses.instances.map((curse) => ({ run, curse }))
  ).reverse();
  const awards = state.runs.flatMap((run) =>
    run.scoring.awards.filter((a) =>
      a.status === "awarded" && a.source.kind !== "seventh_seal"
    ).map((award) => ({ run, award }))
  ).reverse();
  return [
    {
      id: "fix_answer",
      label: ref("game.corrections.kind.fix_answer"),
      hint: ref("game.corrections.kind.fix_answer.hint"),
      approval: APPROVAL.hiderTeam,
      targets: answerTargets(state, resolve),
    },
    {
      id: "revert_curse_clear",
      label: ref("game.corrections.kind.revert_curse_clear"),
      hint: ref("game.corrections.kind.revert_curse_clear.hint"),
      approval: APPROVAL.seekers,
      targets: curses.filter(({ curse }) =>
        curse.gate?.status === "cleared" &&
        curse.attempts.some((a) => a.outcome === "success")
      ).map(({ curse }) => ({
        id: curse.id,
        label: curseName(curse.defId),
      })),
    },
    {
      id: "adjust_clock",
      label: ref("game.corrections.kind.adjust_clock"),
      hint: ref("game.corrections.kind.adjust_clock.hint"),
      approval: APPROVAL.both,
      amount: "signed",
      targets: [...state.runs].reverse().map((run) => ({
        id: run.id,
        label: runLine(run, facts),
      })),
    },
    {
      id: "revoke_award",
      label: ref("game.corrections.kind.revoke_award"),
      hint: ref("game.corrections.kind.revoke_award.hint"),
      approval: APPROVAL.both,
      targets: awards.map(({ run, award }) => ({
        id: `${run.id}${SEP}${award.id}`,
        label: award.source.kind === "curse_penalty"
          ? ref("game.corrections.award.curse", {
            name: resolve(curseName(award.source.defId)),
          })
          : ref("game.corrections.award.timeTrap"),
        detail: ref("game.corrections.award.amount", { amount: award.amount }),
      })),
    },
    {
      id: "add_penalty",
      label: ref("game.corrections.kind.add_penalty"),
      hint: ref("game.corrections.kind.add_penalty.hint"),
      approval: APPROVAL.both,
      amount: "added",
      targets: curses.map(({ run, curse }) => ({
        id: `${run.id}${SEP}${curse.id}`,
        label: curseName(curse.defId),
      })),
    },
  ];
}

// -- the intents -------------------------------------------------------------------

/** What an open sheet is preset to, for a question, a curse or a dispute. */
export interface Preset {
  readonly kind?: ProposalKindId;
  readonly target?: string;
  readonly dispute?: string;
}

/** The intent for the sheet's choices, or `undefined` while it is incomplete. */
export function proposalIntent(
  state: PlayState,
  draft: ProposalDraft,
): Pick<IntentInput, "type" | "payload" | "subject"> | undefined {
  const reason = draft.reason.trim();
  if (draft.kind === undefined || draft.target === undefined || reason === "") {
    return undefined;
  }
  const minutes = Temporal.Duration.from({ minutes: draft.minutes });
  const [first, second] = draft.target.split(SEP);
  const change = ((): object | undefined => {
    switch (draft.kind) {
      case "fix_answer":
        return draft.choice === undefined ? undefined : {
          kind: "fix_answer",
          questionId: draft.target,
          answer: { kind: draft.choice },
          ...(draft.wrongInput ? { wrongInputFix: true } : {}),
        };
      case "revert_curse_clear":
        return { kind: "revert_curse_clear", curseId: draft.target };
      case "adjust_clock":
        return {
          kind: "adjust_clock",
          runId: draft.target,
          delta: draft.direction === "debit" ? minutes.negated() : minutes,
        };
      case "revoke_award":
        return second === undefined ? undefined : {
          kind: "adjust_bonus",
          runId: first,
          op: { type: "revoke", awardId: second },
        };
      case "add_penalty": {
        const defId = state.runs.flatMap((r) => r.curses.instances).find((c) =>
          c.id === second
        )?.defId;
        return second === undefined || defId === undefined ? undefined : {
          kind: "adjust_bonus",
          runId: first,
          op: {
            type: "award",
            source: { kind: "curse_penalty", defId },
            amount: minutes,
          },
        };
      }
    }
  })();
  if (change === undefined) return undefined;
  return {
    type: "ProposeCorrection",
    payload: intentPayload({
      change,
      reason,
      ...(draft.dispute === undefined ? {} : { disputeId: draft.dispute }),
    }),
    subject: "proposal",
  };
}

/** The sheet's choices for a question or a curse, or for a dispute's subject. */
export function presetFor(subject: DisputeSubject): Preset {
  switch (subject.kind) {
    case "question":
      return { kind: "fix_answer", target: subject.id };
    case "curse_clear":
      return { kind: "revert_curse_clear", target: subject.id };
    default:
      return {};
  }
}
