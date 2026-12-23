// Deciding corrections, disputes and re-scoring (01 §8.3, §8.5, §7.2).
//
// Approval (§8.3): the side that owns the fact needs a majority of its active
// players (the proposer counts), the other side needs one. Clock and score
// changes need a majority of both sides. A computed answer needs both sides.
// A side with nobody left to approve hands the decision to the host. The host
// may break a deadlock `HOST_OVERRIDE_AFTER` after the proposal; the event says so.
import {
  accept,
  type DecideContext,
  type Decision,
  type EventDraft,
  reject,
  type Rejection,
} from "../harness.ts";
import { createVisibility } from "../visibility.ts";
import { gameMachine } from "../game/machine.ts";
import {
  activePlayers,
  type GameIntent,
  member,
  type MembershipId,
  type RosterMember,
} from "../game/state.ts";
import type { RunScore } from "../score/score.ts";
import {
  type GeoPoint,
  type PlayEvent,
  type RunEvent,
  type RunRecord,
  runVisibility,
  type StationId,
} from "../run/state.ts";
import type { PlayState } from "../run/state.ts";
import { planChange } from "./plan.ts";
import {
  type ApprovalPolicy,
  type CorrectionEvent,
  type CorrectionEventType,
  type CorrectionId,
  type CorrectionIntent,
  correctionOf,
  type CorrectionRecord,
  correctionVisibility,
  type DisputeId,
  disputeOf,
  type DisputeSubject,
  HOST_OVERRIDE_AFTER,
} from "./state.ts";

type Draft = EventDraft<PlayEvent>;

const vis = createVisibility<CorrectionEvent>(correctionVisibility);
const runVis = createVisibility<RunEvent>(runVisibility);

const no = (code: string, params?: Rejection["params"]) =>
  reject<PlayEvent>(code, params);

function cdraft<T extends CorrectionEventType>(
  type: T,
  payload: Extract<CorrectionEvent, { type: T }>["payload"],
  runId?: string,
): Draft {
  return {
    type,
    ...(runId === undefined ? {} : { runId }),
    payload,
    visibility: vis.visibilityOf(type, payload as never),
  } as unknown as Draft;
}

/** What the corrections need from the rest of the machine. */
export interface CorrectionEnv {
  /** Every stored event so far, oldest first. Plans read targets from it. */
  log?: () => readonly PlayEvent[];
  centerOf(id: StationId): GeoPoint | null;
  /** The score of a scored run from the current state. */
  rescore(state: PlayState, run: RunRecord, now: Temporal.Instant): RunScore;
}

// ---------------------------------------------------------------------------
// Approval

interface Sides {
  hider: readonly RosterMember[];
  seekers: readonly RosterMember[];
}

function sidesOf(state: PlayState, runId: string | null): Sides {
  const run = state.runs.find((r) => r.id === runId) ?? state.runs.at(-1);
  const hiderTeam = run?.hiderTeamId ?? state.game.hiderTeamId;
  const players = activePlayers(state.game);
  return {
    hider: players.filter((p) => p.teamId === hiderTeam),
    seekers: players.filter((p) => p.teamId !== hiderTeam),
  };
}

const majority = (n: number) => Math.floor(n / 2) + 1;

export interface ApprovalProgress {
  hider: { have: number; need: number };
  seekers: { have: number; need: number };
  host: boolean;
  done: boolean;
}

/** How far a proposal is from being applied (also what the UI shows). */
export function approvalProgress(
  state: PlayState,
  c: CorrectionRecord,
): ApprovalProgress {
  const sides = sidesOf(state, c.runId);
  const count = (s: readonly RosterMember[]) =>
    s.filter((p) => c.approvals.includes(p.id)).length;
  const need = (policy: ApprovalPolicy, side: "hider" | "seekers"): number => {
    const n = side === "hider" ? sides.hider.length : sides.seekers.length;
    if (policy === "host") return 0;
    const owner = policy === "both_sides" ||
      (policy === "hider_team") === (side === "hider");
    return Math.min(n, owner ? majority(n) : 1);
  };
  const hostId = state.game.config.roster.members.find((m) => m.isHost)?.id;
  const host = hostId !== undefined && c.approvals.includes(hostId);
  const hider = {
    have: count(sides.hider),
    need: need(c.approvalPolicy, "hider"),
  };
  const seekers = {
    have: count(sides.seekers),
    need: need(c.approvalPolicy, "seekers"),
  };
  const done = c.approvalPolicy === "host"
    ? host
    : hider.have >= hider.need && seekers.have >= seekers.need;
  return { hider, seekers, host, done };
}

/** `host` when a side has nobody to approve. */
function effectivePolicy(
  state: PlayState,
  runId: string | null,
  policy: ApprovalPolicy,
): ApprovalPolicy {
  const sides = sidesOf(state, runId);
  return sides.hider.length === 0 || sides.seekers.length === 0
    ? "host"
    : policy;
}

// ---------------------------------------------------------------------------

function playerOf(state: PlayState, id: unknown): RosterMember | undefined {
  const m = member(state.game, id);
  return m !== undefined && m.role === "player" && m.teamId !== null &&
      !state.game.leftMembers.includes(m.id)
    ? m
    : undefined;
}

const hasTargetOverlap = (a: readonly number[], b: readonly number[]) =>
  a.some((s) => b.includes(s));

/** Everything that follows once a proposal has its approvals. */
function applyDrafts(
  state: PlayState,
  c: CorrectionRecord,
  via: "approvals" | "host",
): Draft[] {
  const out: Draft[] = [cdraft("CorrectionApplied", {
    correctionId: c.id,
    kind: c.kind,
    targetSeqs: c.targetSeqs,
    via,
    scope: c.scope,
    disputeId: c.disputeId,
  }, c.runId ?? undefined)];
  for (const other of state.corrections.corrections) {
    if (
      other.id !== c.id && other.status === "proposed" &&
      hasTargetOverlap(other.targetSeqs, c.targetSeqs)
    ) {
      out.push(cdraft("CorrectionExpired", {
        correctionId: other.id,
        because: c.id,
      }));
    }
  }
  if (c.disputeId !== null) {
    const d = disputeOf(state, c.disputeId);
    if (d !== undefined && d.status === "open") {
      out.push(cdraft("DisputeResolved", {
        disputeId: d.id,
        outcome: "overturned",
        correctionId: c.id,
      }));
    }
  }
  return out;
}

function pauseDrafts(
  state: PlayState,
  ctx: DecideContext,
): Draft[] {
  const d = gameMachine.decide(
    state.game,
    {
      type: "Pause",
      payload: { reason: "other", note: "dispute" },
      intentId: "dispute-pause",
    } satisfies GameIntent,
    ctx,
  );
  return d.ok ? (d.events as unknown as Draft[]) : [];
}

function subjectExists(state: PlayState, s: DisputeSubject): boolean {
  if (s.id === "") return false;
  switch (s.kind) {
    case "question":
      return state.runs.some((r) => r.questions.some((q) => q.id === s.id));
    case "curse_clear":
    case "curse_cost":
      return state.runs.some((r) =>
        r.curses.instances.some((c) => c.id === s.id) ||
        r.curses.casting?.castId === s.id
      );
    case "found":
      return state.runs.some((r) => r.id === s.id);
    case "award":
      return state.runs.some((r) =>
        r.scoring.awards.some((a) => a.id === s.id)
      );
    case "other":
      return true;
  }
}

const MAX_REASON = 500;

export function decideCorrection(
  state: PlayState,
  intent: CorrectionIntent,
  ctx: DecideContext,
  env: CorrectionEnv,
): Decision<PlayEvent> {
  if (intent.type === "RescoreRuns") return rescoreRuns(state, ctx, env);
  const status = state.game.status;
  if (status !== "in_progress" && status !== "completed") {
    return no("error.game_not_in_progress");
  }
  const who = playerOf(state, ctx.actor);
  const isHost = member(state.game, ctx.actor)?.isHost === true;

  switch (intent.type) {
    case "ProposeCorrection": {
      if (who === undefined) return no("error.not_a_player");
      const reason = intent.payload.reason.trim();
      if (reason === "" || reason.length > MAX_REASON) {
        return no("error.correction_reason_invalid");
      }
      const dispute = intent.payload.disputeId;
      if (dispute !== undefined) {
        const d = disputeOf(state, dispute);
        if (d === undefined) return no("error.unknown_dispute");
        if (d.status !== "open") return no("error.dispute_closed");
      }
      const id = `correction-${
        state.corrections.corrections.length + 1
      }` as CorrectionId;
      const plan = planChange(state, intent.payload.change, who.id, id, env);
      if ("code" in plan) return no(plan.code, plan.params);
      // Seekers cannot see a hider-team fact, so they cannot propose to change it.
      if (
        plan.scope === "hider_team" &&
        !sidesOf(state, plan.runId).hider.some((p) => p.id === who.id)
      ) {
        return no("error.not_hider_team");
      }
      const policy = effectivePolicy(state, plan.runId, plan.policy);
      const record: CorrectionRecord = {
        id,
        kind: intent.payload.change.kind,
        proposedBy: who.id,
        proposedAt: ctx.now,
        runId: plan.runId,
        targetSeqs: plan.targetSeqs,
        replacements: plan.replacements,
        reason,
        approvalPolicy: policy,
        scope: plan.scope,
        approvals: [who.id],
        status: "proposed",
        closedAt: null,
        appliedVia: null,
        disputeId: dispute ?? null,
      };
      const drafts = [cdraft("CorrectionProposed", {
        correctionId: id,
        kind: record.kind,
        proposedBy: who.id,
        runId: plan.runId,
        targetSeqs: plan.targetSeqs,
        replacements: plan.replacements,
        reason,
        approvalPolicy: policy,
        scope: plan.scope,
        disputeId: record.disputeId,
      }, plan.runId ?? undefined)];
      if (approvalProgress(state, record).done) {
        drafts.push(...applyDrafts(state, record, "approvals"));
      }
      return accept<PlayEvent>(...drafts);
    }

    case "ApproveCorrection": {
      if (who === undefined) return no("error.not_a_player");
      const c = correctionOf(state, intent.payload.correctionId);
      if (c === undefined) return no("error.unknown_correction");
      if (c.status !== "proposed") return no("error.correction_closed");
      if (c.approvals.includes(who.id)) return no("error.already_approved");
      const next = { ...c, approvals: [...c.approvals, who.id] };
      const drafts = [cdraft("CorrectionApproved", {
        correctionId: c.id,
        by: who.id,
        via: "player",
      })];
      if (approvalProgress(state, next).done) {
        drafts.push(...applyDrafts(state, next, "approvals"));
      }
      return accept<PlayEvent>(...drafts);
    }

    case "RejectCorrection": {
      if (who === undefined) return no("error.not_a_player");
      const c = correctionOf(state, intent.payload.correctionId);
      if (c === undefined) return no("error.unknown_correction");
      if (c.status !== "proposed") return no("error.correction_closed");
      const drafts = [cdraft("CorrectionRejected", {
        correctionId: c.id,
        by: who.id,
      })];
      // The other side refused: the disputed fact stands (§8.5). The
      // proposer withdrawing leaves the dispute open.
      const d = c.disputeId === null
        ? undefined
        : disputeOf(state, c.disputeId);
      if (d !== undefined && d.status === "open" && who.id !== c.proposedBy) {
        drafts.push(cdraft("DisputeResolved", {
          disputeId: d.id,
          outcome: "upheld",
          correctionId: c.id,
        }));
      }
      return accept<PlayEvent>(...drafts);
    }

    case "ForceCorrection": {
      if (!isHost) return no("error.not_host");
      if (!intent.payload.confirmed) return no("error.confirmation_required");
      const c = correctionOf(state, intent.payload.correctionId);
      if (c === undefined) return no("error.unknown_correction");
      if (c.status !== "proposed") return no("error.correction_closed");
      if (
        Temporal.Duration.compare(
          ctx.now.since(c.proposedAt),
          HOST_OVERRIDE_AFTER,
        ) < 0
      ) {
        return no("error.host_override_too_early");
      }
      const hostId = ctx.actor as MembershipId;
      const next = { ...c, approvals: [...c.approvals, hostId] };
      return accept<PlayEvent>(
        cdraft("CorrectionApproved", {
          correctionId: c.id,
          by: hostId,
          via: "host",
        }),
        ...applyDrafts(state, next, "host"),
      );
    }

    case "OpenDispute": {
      if (who === undefined) return no("error.not_a_player");
      const subject = intent.payload.subject;
      if (!subjectExists(state, subject)) return no("error.unknown_subject");
      const open = state.corrections.disputes.some((d) =>
        d.status === "open" && d.subject.kind === subject.kind &&
        d.subject.id === subject.id
      );
      if (open) return no("error.dispute_already_open");
      const disputeId = `dispute-${
        state.corrections.disputes.length + 1
      }` as DisputeId;
      const wantsPause = intent.payload.requestPause === true;
      return accept<PlayEvent>(
        cdraft("DisputeOpened", {
          disputeId,
          subject,
          openedBy: who.id,
          evidenceSeqs: intent.payload.evidenceSeqs ?? [],
          pauseRequested: wantsPause,
        }),
        ...(wantsPause ? pauseDrafts(state, ctx) : []),
      );
    }

    case "WithdrawDispute": {
      if (who === undefined) return no("error.not_a_player");
      const d = disputeOf(state, intent.payload.disputeId);
      if (d === undefined) return no("error.unknown_dispute");
      if (d.status !== "open") return no("error.dispute_closed");
      if (d.openedBy !== who.id) return no("error.not_dispute_opener");
      return accept<PlayEvent>(cdraft("DisputeResolved", {
        disputeId: d.id,
        outcome: "withdrawn",
        correctionId: null,
      }));
    }
  }
}

// ---------------------------------------------------------------------------
// Disputes the other machines already act on

/**
 * The found claim and a curse clear claim have their own dispute events,
 * and the machines already undo the claim. This records the dispute and its
 * outcome, so the audit trail and the dispute list are complete (§8.5).
 */
export function disputeFollowUps(
  state: PlayState,
  events: readonly Draft[],
): Draft[] {
  const out: Draft[] = [];
  let n = state.corrections.disputes.length;
  for (const e of events) {
    let subject: DisputeSubject;
    let by: MembershipId;
    if (e.type === "HiderFoundDisputed") {
      subject = { kind: "found", id: String(e.runId) };
      by = (e.payload as { disputedBy: MembershipId }).disputedBy;
    } else if (e.type === "CurseClearDisputed") {
      const p = e.payload as { curseId: string; by: MembershipId };
      subject = { kind: "curse_clear", id: p.curseId };
      by = p.by;
    } else {
      continue;
    }
    const disputeId = `dispute-${++n}` as DisputeId;
    out.push(
      cdraft("DisputeOpened", {
        disputeId,
        subject,
        openedBy: by,
        evidenceSeqs: [],
        pauseRequested: false,
      }, e.runId),
      // The claim was rejected, which is what the opener asked for.
      cdraft("DisputeResolved", {
        disputeId,
        outcome: "overturned",
        correctionId: null,
      }, e.runId),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Re-scoring

const same = (a: Temporal.Duration, b: Temporal.Duration) =>
  Temporal.Duration.compare(a, b) === 0;

/**
 * System only. Run after a re-fold: every scored run whose score no longer
 * matches its state gets a new `RunScored` with the next version (§7.2).
 * Standings read the run scores, so they follow.
 */
function rescoreRuns(
  state: PlayState,
  ctx: DecideContext,
  env: CorrectionEnv,
): Decision<PlayEvent> {
  if (ctx.actor !== "system") return no("error.system_only");
  const out: Draft[] = [];
  for (const run of state.runs) {
    const old = run.scoring.score;
    if (run.phase !== "scored" || old === null) continue;
    const score = env.rescore(state, run, ctx.now);
    if (
      same(score.total, old.total) && same(score.hiderClock, old.hiderClock) &&
      same(score.awards, old.awards) && same(score.handBonus, old.handBonus)
    ) {
      continue;
    }
    const payload = { score, version: run.scoring.scoreVersion + 1 };
    out.push({
      type: "RunScored",
      runId: run.id,
      payload,
      visibility: runVis.visibilityOf("RunScored", payload),
      actor: "system",
    } as unknown as Draft);
  }
  return accept<PlayEvent>(...out);
}
