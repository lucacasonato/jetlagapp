// Shared data for the correction stories and tests. The copy of a question or
// a curse is fixture text; the rest is the catalog's. Call these from a
// story's render, not at module load, because they use Temporal.

import { value } from "@jetlag/fixtures/messages";
import { storyClockStart } from "../storydata-game.ts";
import type {
  AuditEntryView,
  CorrectionsView,
  DisputeView,
  ProposalKindOption,
  RequestView,
} from "./corrections.ts";

const ask = (key: string) => ({ key });

/** The kinds a player can ask for, with their targets, as the rules allow now. */
export function storyKinds(): ProposalKindOption[] {
  return [
    {
      id: "fix_answer",
      label: ask("game.corrections.kind.fix_answer"),
      hint: ask("game.corrections.kind.fix_answer.hint"),
      approval: ask("game.corrections.approval.hiderTeam"),
      targets: [
        {
          id: "q-1",
          label: value("Is your station inside Zone 2?"),
          detail: {
            key: "game.corrections.target.answerWas",
            params: { answer: "Yes" },
          },
          choices: [
            { id: "yes", label: ask("ask.answer.yes") },
            { id: "no", label: ask("ask.answer.no") },
          ],
        },
        {
          id: "q-2",
          label: value("Are you closer to the lake than we are?"),
          detail: {
            key: "game.corrections.target.answerWas",
            params: { answer: "Closer" },
          },
          computed: true,
          approval: ask("game.corrections.approval.both"),
          choices: [
            { id: "closer", label: ask("ask.answer.closer") },
            { id: "further", label: ask("ask.answer.further") },
          ],
        },
      ],
    },
    {
      id: "revert_curse_clear",
      label: ask("game.corrections.kind.revert_curse_clear"),
      hint: ask("game.corrections.kind.revert_curse_clear.hint"),
      approval: ask("game.corrections.approval.seekers"),
      targets: [{ id: "curse-1", label: value("Curse of the Luxury Car") }],
    },
    {
      id: "adjust_clock",
      label: ask("game.corrections.kind.adjust_clock"),
      hint: ask("game.corrections.kind.adjust_clock.hint"),
      approval: ask("game.corrections.approval.both"),
      amount: "signed",
      targets: [{ id: "run-1", label: value("Run 1, Team Blue") }],
    },
    {
      id: "revoke_award",
      label: ask("game.corrections.kind.revoke_award"),
      hint: ask("game.corrections.kind.revoke_award.hint"),
      approval: ask("game.corrections.approval.both"),
      targets: [],
    },
    {
      id: "add_penalty",
      label: ask("game.corrections.kind.add_penalty"),
      hint: ask("game.corrections.kind.add_penalty.hint"),
      approval: ask("game.corrections.approval.both"),
      amount: "added",
      targets: [{ id: "curse-1", label: value("Curse of the Luxury Car") }],
    },
  ];
}

const request = (
  patch: Partial<RequestView> & { id: string },
): RequestView => ({
  kind: "adjust_clock",
  title: ask("game.corrections.kind.adjust_clock"),
  changes: [{
    key: "game.corrections.change.credit",
    params: { amount: Temporal.Duration.from({ minutes: 5 }) },
  }],
  reason: value("Our pause reached the server late."),
  by: value("Mia"),
  at: storyClockStart(),
  status: "proposed",
  via: null,
  lines: [
    { side: "hider", have: 1, need: 1 },
    { side: "seekers", have: 0, need: 1 },
  ],
  approved: false,
  mine: false,
  canApprove: true,
  canReject: true,
  override: undefined,
  dispute: undefined,
  sending: false,
  refused: undefined,
  ...patch,
});

/** A request that waits on the viewer. */
export const storyOpenRequest = (): RequestView =>
  request({ id: "correction-1" });

/** The viewer's own request: they can only withdraw it. */
export const storyMineRequest = (): RequestView =>
  request({
    id: "correction-2",
    mine: true,
    approved: true,
    canApprove: false,
    lines: [
      { side: "hider", have: 0, need: 1 },
      { side: "seekers", have: 1, need: 1 },
    ],
  });

/** The host may override from five minutes on. */
export const storyOverrideRequest = (open: boolean): RequestView =>
  request({
    id: "correction-3",
    canApprove: false,
    canReject: false,
    approved: false,
    override: { at: storyClockStart().add({ minutes: 5 }), open },
  });

export const storyAppliedRequest = (
  via: "approvals" | "host" = "approvals",
): RequestView =>
  request({
    id: via === "host" ? "correction-4-host" : "correction-4",
    status: "applied",
    via,
    canApprove: false,
    canReject: false,
    approved: true,
    kind: "fix_answer",
    title: ask("game.corrections.kind.fix_answer"),
    changes: [
      {
        key: "game.corrections.change.answerTo",
        params: { question: "Is your station inside Zone 2?", to: "No" },
      },
    ],
    dispute: value("Is your station inside Zone 2?"),
  });

export const storyRejectedRequest = (): RequestView =>
  request({
    id: "correction-5",
    status: "rejected",
    canApprove: false,
    canReject: false,
  });

export const storyOpenDispute = (): DisputeView => ({
  id: "dispute-1",
  subject: value("Is your station inside Zone 2?"),
  by: value("Mia"),
  at: storyClockStart(),
  status: "open",
  paused: false,
  canPropose: true,
  canWithdraw: true,
  sending: false,
  refused: undefined,
});

export const storyView = (): CorrectionsView => ({
  requests: [storyOpenRequest(), storyAppliedRequest(), storyRejectedRequest()],
  disputes: [storyOpenDispute()],
  pending: [],
  waiting: 1,
});

export function storyEntries(): AuditEntryView[] {
  const at = storyClockStart();
  return [
    {
      id: "e1",
      at,
      label: ask("game.audit.event.questionAsked"),
      type: "QuestionAsked",
      actor: value("Mia"),
      detail: value("Is your station inside Zone 2?"),
      group: "play",
      supersededBy: undefined,
      redacted: false,
    },
    {
      id: "e2",
      at: at.add({ minutes: 2 }),
      label: ask("game.audit.event.questionAnswered"),
      type: "QuestionAnswered",
      actor: value("Leo"),
      detail: { key: "game.audit.detail.answer", params: { answer: "Yes" } },
      group: "play",
      supersededBy: "4",
      redacted: false,
    },
    {
      id: "e3",
      at: at.add({ minutes: 9 }),
      label: ask("game.audit.event.disputeOpened"),
      type: "DisputeOpened",
      actor: value("Mia"),
      detail: undefined,
      group: "correction",
      supersededBy: undefined,
      redacted: false,
    },
    {
      id: "e4",
      at: at.add({ minutes: 11 }),
      label: ask("game.audit.event.correctionProposed"),
      type: "CorrectionProposed",
      actor: undefined,
      detail: undefined,
      group: "correction",
      supersededBy: undefined,
      redacted: true,
    },
    {
      id: "e5",
      at: at.add({ minutes: 14 }),
      label: ask("game.audit.event.correctionApplied"),
      type: "CorrectionApplied",
      actor: undefined,
      detail: undefined,
      group: "correction",
      supersededBy: undefined,
      redacted: false,
    },
  ];
}
