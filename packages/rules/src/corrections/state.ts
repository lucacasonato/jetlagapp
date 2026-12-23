// Corrections, disputes and the clock adjustment (01 §1.9, §8.3, §8.5).
//
// The event log is append-only. A correction names events to supersede and
// carries the events that take their place. Nothing is edited: `CorrectionApplied`
// marks the targets superseded, and `refold.ts` rebuilds state from the stream
// without them. The ledger in `PlayState.corrections` is what the machine
// reads to decide; it is folded like everything else.
//
// Visibility (01 §9). The hider team sees every correction in full. A
// correction of a public fact (an answer, a clear, a bonus, the clock) shows
// the other viewers its kind and its public replacements. A correction of a
// hider-team fact (a discard, the station) shows them only that one exists,
// so the approving seeker decides blind.
import { minutes, ZERO } from "@jetlag/time";
import type { DomainEvent, Id, Intent, Visibility } from "../harness.ts";
import { defineVisibility, pick } from "../visibility.ts";
import type { MembershipId } from "../game/state.ts";
import type { CardId } from "../deck/state.ts";
import type { CurseId } from "../curses/state.ts";
import type { AwardSource } from "../score/score.ts";
import type { QuestionAnswer, QuestionId } from "../questions/state.ts";
import type { PlayState, RunId, StationId } from "../run/state.ts";

export type CorrectionId = Id<"Correction">;
export type DisputeId = Id<"Dispute">;

/** The host may break a deadlock this long after the proposal (§8.3). */
export const HOST_OVERRIDE_AFTER = minutes(5);

// ---------------------------------------------------------------------------
// Records

export type CorrectionKind =
  | "fix_answer"
  | "revert_curse_clear"
  | "adjust_clock"
  | "restore_card"
  | "adjust_bonus"
  | "change_station";

/** Who must approve (§1.9). `host` when a side has nobody left to approve. */
export type ApprovalPolicy =
  | "hider_team"
  | "seeker_side"
  | "both_sides"
  | "host";

export type CorrectionStatus = "proposed" | "applied" | "rejected" | "expired";

/** Who can see what the correction changes. */
export type CorrectionScope = "public" | "hider_team";

/**
 * An event to fold in place of the superseded ones. The harness fields are
 * filled in by the refold. `visibility` is the replacement's own (01 §9): a
 * viewer outside it does not see the draft in the proposal.
 */
export interface ReplacementDraft {
  type: string;
  runId?: RunId;
  payload: unknown;
  visibility: Visibility;
}

export interface CorrectionRecord {
  id: CorrectionId;
  kind: CorrectionKind;
  proposedBy: MembershipId;
  proposedAt: Temporal.Instant;
  runId: RunId | null;
  targetSeqs: readonly number[];
  replacements: readonly ReplacementDraft[];
  reason: string;
  approvalPolicy: ApprovalPolicy;
  scope: CorrectionScope;
  /** Includes the proposer. */
  approvals: readonly MembershipId[];
  status: CorrectionStatus;
  closedAt: Temporal.Instant | null;
  appliedVia: "approvals" | "host" | null;
  disputeId: DisputeId | null;
}

export type DisputeSubjectKind =
  | "question"
  | "curse_clear"
  | "curse_cost"
  | "found"
  | "award"
  | "other";

export interface DisputeSubject {
  kind: DisputeSubjectKind;
  id: string;
}

export type DisputeStatus =
  | "open"
  | "resolved_upheld"
  | "resolved_overturned"
  | "withdrawn";

export interface DisputeRecord {
  id: DisputeId;
  subject: DisputeSubject;
  runId: RunId | null;
  openedBy: MembershipId;
  openedAt: Temporal.Instant;
  /** Events pinned in the dispute thread (§8.5). */
  evidenceSeqs: readonly number[];
  pauseRequested: boolean;
  status: DisputeStatus;
  resolution: CorrectionId | null;
}

export interface CorrectionsState {
  corrections: readonly CorrectionRecord[];
  disputes: readonly DisputeRecord[];
  /** Superseded event seq (as a string) and the correction that did it. */
  superseded: Readonly<Record<string, CorrectionId>>;
  /** Signed sum of the applied clock adjustments per run id. */
  clockAdjustments: Readonly<Record<string, Temporal.Duration>>;
}

export function emptyCorrections(): CorrectionsState {
  return {
    corrections: [],
    disputes: [],
    superseded: {},
    clockAdjustments: {},
  };
}

export function correctionOf(
  state: PlayState,
  id: CorrectionId,
): CorrectionRecord | undefined {
  return state.corrections.corrections.find((c) => c.id === id);
}

export function disputeOf(
  state: PlayState,
  id: DisputeId,
): DisputeRecord | undefined {
  return state.corrections.disputes.find((d) => d.id === id);
}

export function isSuperseded(state: PlayState, seq: number): boolean {
  return Object.hasOwn(state.corrections.superseded, String(seq));
}

/** The signed hider-clock adjustment of a run, `PT0S` if none. */
export function clockAdjustmentOf(
  state: PlayState,
  runId: RunId,
): Temporal.Duration {
  return state.corrections.clockAdjustments[runId] ?? ZERO;
}

// ---------------------------------------------------------------------------
// Events

type CEv<T extends string, P> = DomainEvent<T, P>;

export type CorrectionEvent =
  | CEv<"CorrectionProposed", {
    correctionId: CorrectionId;
    kind: CorrectionKind;
    proposedBy: MembershipId;
    runId: RunId | null;
    targetSeqs: readonly number[];
    replacements: readonly ReplacementDraft[];
    reason: string;
    approvalPolicy: ApprovalPolicy;
    scope: CorrectionScope;
    disputeId: DisputeId | null;
  }>
  | CEv<"CorrectionApproved", {
    correctionId: CorrectionId;
    by: MembershipId;
    via: "player" | "host";
  }>
  | CEv<"CorrectionRejected", { correctionId: CorrectionId; by: MembershipId }>
  /** Another correction took one of its targets. */
  | CEv<"CorrectionExpired", {
    correctionId: CorrectionId;
    because: CorrectionId;
  }>
  /**
   * The targets are superseded from here on. The replacements are the ones
   * in the proposal. State is stale until the stream is re-folded.
   */
  | CEv<"CorrectionApplied", {
    correctionId: CorrectionId;
    kind: CorrectionKind;
    targetSeqs: readonly number[];
    via: "approvals" | "host";
    scope: CorrectionScope;
    disputeId: DisputeId | null;
  }>
  /** A replacement event: credits or debits a run's hider clock. */
  | CEv<"ClockAdjusted", {
    correctionId: CorrectionId;
    runId: RunId;
    /** Signed. */
    delta: Temporal.Duration;
  }>
  | CEv<"DisputeOpened", {
    disputeId: DisputeId;
    subject: DisputeSubject;
    openedBy: MembershipId;
    evidenceSeqs: readonly number[];
    pauseRequested: boolean;
  }>
  | CEv<"DisputeResolved", {
    disputeId: DisputeId;
    outcome: "upheld" | "overturned" | "withdrawn";
    correctionId: CorrectionId | null;
  }>;

export type CorrectionEventType = CorrectionEvent["type"];

const PUBLIC = { visibility: "public", reveals: [] } as const;
const END = [{ kind: "end_of_run", project: "full" }] as const;

/**
 * The hider team sees every correction in full. For everyone else a
 * hider-team correction is a bare notice: no kind, targets or contents. A
 * public correction shows its kind, its reason and the replacements that are
 * public events themselves, so the side that must approve knows what it
 * agrees to. The target seqs stay with the hider team.
 */
export const correctionVisibility = defineVisibility<CorrectionEvent>({
  CorrectionProposed: {
    visibility: "hider_team",
    redact: (p) =>
      p.scope === "public"
        ? {
          ...pick(p, [
            "correctionId",
            "kind",
            "proposedBy",
            "runId",
            "reason",
            "approvalPolicy",
            "scope",
            "disputeId",
          ]),
          replacements: p.replacements.filter((r) => r.visibility === "public"),
        }
        : pick(p, ["correctionId", "scope", "approvalPolicy", "disputeId"]),
    reveals: END,
  },
  CorrectionApproved: PUBLIC,
  CorrectionRejected: PUBLIC,
  CorrectionExpired: PUBLIC,
  CorrectionApplied: {
    visibility: "hider_team",
    redact: (p) =>
      p.scope === "public"
        ? pick(p, ["correctionId", "kind", "scope", "via", "disputeId"])
        : pick(p, ["correctionId", "scope", "via", "disputeId"]),
    reveals: END,
  },
  ClockAdjusted: PUBLIC,
  DisputeOpened: PUBLIC,
  DisputeResolved: PUBLIC,
});

export const CORRECTION_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(correctionVisibility),
);

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

/**
 * What a player asks to change. Each kind is a guided correction (§8.3): the
 * machine finds the events to supersede and builds the replacements.
 */
export type CorrectionChange =
  /** Replace the sent answer. A computed answer needs `wrongInputFix`. */
  | {
    kind: "fix_answer";
    questionId: QuestionId;
    answer: QuestionAnswer;
    wrongInputFix?: boolean;
  }
  /** The clear of a curse was wrong: the claim is disputed instead. */
  | { kind: "revert_curse_clear"; curseId: CurseId }
  /** Credit (positive) or debit the hider clock, e.g. a late-delivered pause. */
  | { kind: "adjust_clock"; runId: RunId; delta: Temporal.Duration }
  | { kind: "restore_card"; runId: RunId; cardId: CardId }
  | {
    kind: "adjust_bonus";
    runId: RunId;
    op:
      | { type: "revoke"; awardId: string }
      | { type: "award"; source: AwardSource; amount: Temporal.Duration };
  }
  | { kind: "change_station"; runId: RunId; stationId: StationId };

export type CorrectionIntent =
  | Intent<"ProposeCorrection", {
    change: CorrectionChange;
    reason: string;
    /** The dispute this correction settles, if any. */
    disputeId?: DisputeId;
  }>
  | Intent<"ApproveCorrection", { correctionId: CorrectionId }>
  /** Also how the proposer withdraws. */
  | Intent<"RejectCorrection", { correctionId: CorrectionId }>
  /** Host only, `HOST_OVERRIDE_AFTER` after the proposal. */
  | Intent<
    "ForceCorrection",
    { correctionId: CorrectionId; confirmed: boolean }
  >
  | Intent<"OpenDispute", {
    subject: DisputeSubject;
    evidenceSeqs?: readonly number[];
    /** Also pause the game (§8.5). */
    requestPause?: boolean;
  }>
  | Intent<"WithdrawDispute", { disputeId: DisputeId }>
  // System only. Scores a run again when a correction changed its score.
  | Intent<"RescoreRuns", Record<string, never>>;

export const CORRECTION_INTENT_TYPES: ReadonlySet<string> = new Set<
  CorrectionIntent["type"]
>([
  "ProposeCorrection",
  "ApproveCorrection",
  "RejectCorrection",
  "ForceCorrection",
  "OpenDispute",
  "WithdrawDispute",
  "RescoreRuns",
]);

// ---------------------------------------------------------------------------
// Evolve

function setCorrection(
  s: CorrectionsState,
  id: CorrectionId,
  f: (c: CorrectionRecord) => CorrectionRecord,
): CorrectionsState {
  return {
    ...s,
    corrections: s.corrections.map((c) => c.id === id ? f(c) : c),
  };
}

function setDispute(
  s: CorrectionsState,
  id: DisputeId,
  f: (d: DisputeRecord) => DisputeRecord,
): CorrectionsState {
  return { ...s, disputes: s.disputes.map((d) => d.id === id ? f(d) : d) };
}

function evolveLedger(
  s: CorrectionsState,
  event: CorrectionEvent,
): CorrectionsState {
  const at = event.at;
  switch (event.type) {
    case "CorrectionProposed": {
      const p = event.payload;
      return {
        ...s,
        corrections: [...s.corrections, {
          id: p.correctionId,
          kind: p.kind,
          proposedBy: p.proposedBy,
          proposedAt: at,
          runId: p.runId,
          targetSeqs: p.targetSeqs,
          replacements: p.replacements,
          reason: p.reason,
          approvalPolicy: p.approvalPolicy,
          scope: p.scope,
          approvals: [p.proposedBy],
          status: "proposed",
          closedAt: null,
          appliedVia: null,
          disputeId: p.disputeId,
        }],
      };
    }

    case "CorrectionApproved":
      return setCorrection(s, event.payload.correctionId, (c) => ({
        ...c,
        approvals: c.approvals.includes(event.payload.by)
          ? c.approvals
          : [...c.approvals, event.payload.by],
      }));

    case "CorrectionRejected":
      return setCorrection(s, event.payload.correctionId, (c) => ({
        ...c,
        status: "rejected",
        closedAt: at,
      }));

    case "CorrectionExpired":
      return setCorrection(s, event.payload.correctionId, (c) => ({
        ...c,
        status: "expired",
        closedAt: at,
      }));

    case "CorrectionApplied": {
      const p = event.payload;
      const superseded = { ...s.superseded };
      for (const seq of p.targetSeqs) superseded[String(seq)] = p.correctionId;
      return setCorrection({ ...s, superseded }, p.correctionId, (c) => ({
        ...c,
        status: "applied",
        closedAt: at,
        appliedVia: p.via,
      }));
    }

    case "ClockAdjusted": {
      const prior = s.clockAdjustments[event.payload.runId] ?? ZERO;
      return {
        ...s,
        clockAdjustments: {
          ...s.clockAdjustments,
          [event.payload.runId]: prior.add(event.payload.delta),
        },
      };
    }

    case "DisputeOpened": {
      const p = event.payload;
      return {
        ...s,
        disputes: [...s.disputes, {
          id: p.disputeId,
          subject: p.subject,
          runId: event.runId ?? null,
          openedBy: p.openedBy,
          openedAt: at,
          evidenceSeqs: p.evidenceSeqs,
          pauseRequested: p.pauseRequested,
          status: "open",
          resolution: null,
        }],
      };
    }

    case "DisputeResolved":
      return setDispute(s, event.payload.disputeId, (d) => ({
        ...d,
        status: event.payload.outcome === "upheld"
          ? "resolved_upheld"
          : event.payload.outcome === "overturned"
          ? "resolved_overturned"
          : "withdrawn",
        resolution: event.payload.correctionId,
      }));
  }
}

export function evolveCorrections(
  state: PlayState,
  event: CorrectionEvent,
): PlayState {
  return { ...state, corrections: evolveLedger(state.corrections, event) };
}
