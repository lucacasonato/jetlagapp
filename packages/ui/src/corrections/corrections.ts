// What the correction components show (03 §5.13, 04 §5.9). The numbers and the
// decisions are the rules' (`approvalProgress`, the guided changes of
// `ProposeCorrection`); these are the plain shapes the controller hands over.
import type { TextContent } from "../msg.ts";

/** A guided correction a player can ask for. */
export const PROPOSAL_KINDS = [
  "fix_answer",
  "revert_curse_clear",
  "adjust_clock",
  "revoke_award",
  "add_penalty",
] as const;
export type ProposalKindId = (typeof PROPOSAL_KINDS)[number];

/** How a request stands. */
export type RequestStatus = "proposed" | "applied" | "rejected" | "expired";

export type DisputeState = "open" | "upheld" | "overturned" | "withdrawn";

/** One answer a fix can set. */
export interface ProposalChoice {
  readonly id: string;
  readonly label: TextContent;
}

/** The thing a correction changes: a question, a curse, a run, an award. */
export interface ProposalTarget {
  readonly id: string;
  readonly label: TextContent;
  readonly detail?: TextContent | undefined;
  /** The answers to pick from, for a fix of an answer. */
  readonly choices?: readonly ProposalChoice[] | undefined;
  /** The answer was computed: the map is the referee, so say why it was wrong. */
  readonly computed?: boolean | undefined;
  /** Who has to agree, when it differs from the kind's default. */
  readonly approval?: TextContent | undefined;
}

export interface ProposalKindOption {
  readonly id: ProposalKindId;
  readonly label: TextContent;
  readonly hint: TextContent;
  /** Who has to agree. */
  readonly approval: TextContent;
  readonly targets: readonly ProposalTarget[];
  /** A length of time goes with it: credited or debited, or always added. */
  readonly amount?: "signed" | "added" | undefined;
}

/** The sheet's choices so far. */
export interface ProposalDraft {
  readonly open: boolean;
  /** The index of the step. */
  readonly step: number;
  readonly kind: ProposalKindId | undefined;
  readonly target: string | undefined;
  readonly choice: string | undefined;
  readonly direction: "credit" | "debit";
  readonly minutes: number;
  /** The location data was wrong (a computed answer). */
  readonly wrongInput: boolean;
  readonly reason: string;
  /** A dispute this correction settles. */
  readonly dispute: string | undefined;
}

export const CLOSED_DRAFT: ProposalDraft = {
  open: false,
  step: 0,
  kind: undefined,
  target: undefined,
  choice: undefined,
  direction: "credit",
  minutes: 5,
  wrongInput: false,
  reason: "",
  dispute: undefined,
};

export const REASON_MAX = 500;
export const MINUTES_MAX = 240;

export type ProposalStepId = "kind" | "details" | "reason";

export const PROPOSAL_STEPS: readonly ProposalStepId[] = [
  "kind",
  "details",
  "reason",
];

/** The chosen kind's option, if any. */
export function optionOf(
  kinds: readonly ProposalKindOption[],
  draft: ProposalDraft,
): ProposalKindOption | undefined {
  return kinds.find((k) => k.id === draft.kind);
}

/** The chosen target, if any. */
export function targetOf(
  kinds: readonly ProposalKindOption[],
  draft: ProposalDraft,
): ProposalTarget | undefined {
  return optionOf(kinds, draft)?.targets.find((t) => t.id === draft.target);
}

/**
 * Why the step cannot be left yet, or `undefined` when it can. The reasons are
 * message keys of the catalog; the screen shows the first one.
 */
export function stepReason(
  kinds: readonly ProposalKindOption[],
  draft: ProposalDraft,
  step: ProposalStepId,
): string | undefined {
  const option = optionOf(kinds, draft);
  if (step === "kind") {
    if (option === undefined) return "game.corrections.invalid.kind";
    return option.targets.length === 0
      ? "game.corrections.invalid.noTargets"
      : undefined;
  }
  const target = targetOf(kinds, draft);
  if (step === "details") {
    if (target === undefined) return "game.corrections.invalid.target";
    if (target.choices !== undefined && draft.choice === undefined) {
      return "game.corrections.invalid.choice";
    }
    if (target.computed === true && !draft.wrongInput) {
      return "game.corrections.invalid.wrongInput";
    }
    if (
      option?.amount !== undefined &&
      !(draft.minutes >= 1 && draft.minutes <= MINUTES_MAX)
    ) return "game.corrections.invalid.minutes";
    return undefined;
  }
  const reason = draft.reason.trim();
  return reason === "" || reason.length > REASON_MAX
    ? "game.corrections.invalid.reason"
    : undefined;
}

// -- the requests ---------------------------------------------------------------

/** How far a request is from its approvals. */
export interface ApprovalLine {
  readonly side: "hider" | "seekers" | "host";
  readonly have: number;
  readonly need: number;
}

export interface RequestView {
  readonly id: string;
  readonly kind: ProposalKindId | undefined;
  readonly title: TextContent;
  /** What changes, one line each. */
  readonly changes: readonly TextContent[];
  readonly reason: TextContent | undefined;
  readonly by: TextContent | undefined;
  readonly at: Temporal.Instant;
  readonly status: RequestStatus;
  /** How it was applied: by the approvals, or by the host over a deadlock. */
  readonly via: "approvals" | "host" | null;
  readonly lines: readonly ApprovalLine[];
  /** The viewer already agreed. */
  readonly approved: boolean;
  readonly mine: boolean;
  readonly canApprove: boolean;
  readonly canReject: boolean;
  /** The host's override: when it opens, and whether it has. */
  readonly override:
    | { readonly at: Temporal.Instant; readonly open: boolean }
    | undefined;
  /** The dispute this request settles. */
  readonly dispute: TextContent | undefined;
  /** An answer to this request is on its way. */
  readonly sending: boolean;
  readonly refused: TextContent | undefined;
}

export interface DisputeView {
  readonly id: string;
  readonly subject: TextContent;
  readonly by: TextContent | undefined;
  readonly at: Temporal.Instant;
  readonly status: DisputeState;
  readonly paused: boolean;
  /** A request that settles it, if one was made. */
  readonly canPropose: boolean;
  readonly canWithdraw: boolean;
  readonly sending: boolean;
  readonly refused: TextContent | undefined;
}

/** What the viewer asked for that the server has not answered. */
export interface PendingView {
  readonly id: string;
  readonly kind: "proposal" | "dispute";
  readonly waiting: boolean;
  readonly refused: TextContent | undefined;
}

export interface CorrectionsView {
  readonly requests: readonly RequestView[];
  readonly disputes: readonly DisputeView[];
  readonly pending: readonly PendingView[];
  /** How many requests wait for this viewer to agree. */
  readonly waiting: number;
}

// -- the audit log ------------------------------------------------------------------

/** `testing` is what a tester did with the test tools, not play. */
export type AuditGroup = "play" | "correction" | "testing";

export interface AuditEntryView {
  readonly id: string;
  readonly at: Temporal.Instant;
  /** What happened, in words. */
  readonly label: TextContent;
  /** The event's own name, for people who compare it with a report. */
  readonly type: string;
  readonly actor: TextContent | undefined;
  readonly detail: TextContent | undefined;
  readonly group: AuditGroup;
  /** The correction that took this event out of the state. */
  readonly supersededBy: string | undefined;
  /** The viewer got a bare notice: the contents are not theirs to see. */
  readonly redacted: boolean;
}
