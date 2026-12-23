// What each guided correction supersedes and what replaces it (01 §8.3).
//
// A plan reads the stored stream through the `log` port: the machine's state
// has no event history, and the targets are events. Superseded events are
// skipped, so a second correction of the same fact targets the replacement's
// source, not a ghost.
import { getQuestion } from "../catalog/questions.ts";
import { gameVisibility } from "../events.ts";
import type { Rejection } from "../harness.ts";
import type { MembershipId } from "../game/state.ts";
import {
  type ApprovalPolicy,
  type CorrectionChange,
  type CorrectionId,
  type CorrectionScope,
  isSuperseded,
  type ReplacementDraft,
} from "./state.ts";
import type {
  GeoPoint,
  PlayEvent,
  PlayState,
  RunId,
  RunRecord,
  StationId,
} from "../run/state.ts";

export interface Plan {
  runId: RunId | null;
  targetSeqs: readonly number[];
  replacements: readonly ReplacementDraft[];
  policy: ApprovalPolicy;
  scope: CorrectionScope;
}

export interface PlanEnv {
  log?: () => readonly PlayEvent[];
  centerOf(id: StationId): GeoPoint | null;
}

const no = (code: string, params?: Rejection["params"]): Rejection =>
  params === undefined ? { code } : { code, params };

/** A replacement with the visibility its own event type has. */
function rep(
  type: PlayEvent["type"],
  runId: RunId,
  payload: unknown,
): ReplacementDraft {
  return {
    type,
    runId,
    payload,
    visibility: gameVisibility.visibilityOf(type, payload as never),
  };
}

const runById = (s: PlayState, id: RunId): RunRecord | undefined =>
  s.runs.find((r) => r.id === id);

/** Live (not superseded) events of one type, oldest first. */
function live<T extends PlayEvent["type"]>(
  state: PlayState,
  log: readonly PlayEvent[],
  type: T,
  run?: RunId,
): Extract<PlayEvent, { type: T }>[] {
  return log.filter((e) =>
    e.type === type && !isSuperseded(state, e.seq) &&
    (run === undefined || e.runId === run)
  ) as Extract<PlayEvent, { type: T }>[];
}

/**
 * The events a confirmed clear caused: those of the same intent, or for a
 * timer the unbroken run of events written at the same instant.
 */
function causedBy(
  state: PlayState,
  log: readonly PlayEvent[],
  first: PlayEvent,
): number[] {
  const out = [first.seq];
  for (const e of log) {
    if (e.seq <= first.seq || isSuperseded(state, e.seq)) continue;
    const same = first.intentId !== undefined
      ? e.intentId === first.intentId
      : e.actor === first.actor && e.at.equals(first.at) &&
        e.seq === out.at(-1)! + 1;
    if (same) out.push(e.seq);
    else if (first.intentId === undefined) break;
  }
  return out;
}

export function planChange(
  state: PlayState,
  change: CorrectionChange,
  by: MembershipId,
  id: CorrectionId,
  env: PlanEnv,
): Plan | Rejection {
  const needLog = (): readonly PlayEvent[] | Rejection =>
    env.log === undefined ? no("error.corrections_unavailable") : env.log();

  switch (change.kind) {
    case "fix_answer": {
      const log = needLog();
      if ("code" in log) return log;
      const run = state.runs.find((r) =>
        r.questions.some((q) => q.id === change.questionId)
      );
      const q = run?.questions.find((x) => x.id === change.questionId);
      if (run === undefined || q === undefined) {
        return no("error.unknown_question");
      }
      const sent = live(state, log, "QuestionAnswered", run.id).findLast((e) =>
        e.payload.questionId === q.id
      );
      if (sent === undefined) return no("error.correction_no_target");
      const def = getQuestion(q.catalogId);
      const kind = change.answer.kind;
      if (
        !(def.answerKinds as readonly string[]).includes(kind) &&
        kind !== "cannot_answer"
      ) {
        return no("error.answer_kind_invalid", { kind });
      }
      const computed = sent.payload.publicProvenance === "computed";
      // The map is never wrong during a game (V2-1, §4.7).
      if (computed && change.wrongInputFix !== true) {
        return no("error.correction_needs_wrong_input");
      }
      // The corrected value is no longer backed by a computation, so the
      // true provenance of a computed answer becomes `human` too.
      const provenance = computed
        ? live(state, log, "QuestionAnswerProvenance", run.id).findLast((e) =>
          e.payload.questionId === q.id
        )
        : undefined;
      return {
        runId: run.id,
        targetSeqs: [
          sent.seq,
          ...(provenance === undefined ? [] : [provenance.seq]),
        ],
        replacements: [
          rep("QuestionAnswered", run.id, {
            ...sent.payload,
            answer: change.answer,
            publicProvenance: computed
              ? "human"
              : sent.payload.publicProvenance,
          }),
          ...(provenance === undefined ? [] : [
            rep("QuestionAnswerProvenance", run.id, {
              ...provenance.payload,
              provenance: "human",
              computationId: null,
            }),
          ]),
        ],
        policy: computed ? "both_sides" : "hider_team",
        scope: "public",
      };
    }

    case "revert_curse_clear": {
      const log = needLog();
      if ("code" in log) return log;
      const run = state.runs.find((r) =>
        r.curses.instances.some((c) => c.id === change.curseId)
      );
      if (run === undefined) return no("error.unknown_curse");
      const confirmed = live(state, log, "CurseClearConfirmed", run.id)
        .findLast((e) => e.payload.curseId === change.curseId);
      if (confirmed === undefined || confirmed.payload.attemptId === null) {
        return no("error.correction_no_target");
      }
      return {
        runId: run.id,
        targetSeqs: causedBy(state, log, confirmed),
        replacements: [rep("CurseClearDisputed", run.id, {
          curseId: change.curseId,
          attemptId: confirmed.payload.attemptId,
          by,
        })],
        policy: "seeker_side",
        scope: "public",
      };
    }

    case "adjust_clock": {
      const run = runById(state, change.runId);
      if (run === undefined) return no("error.unknown_run");
      if (change.delta.sign === 0) return no("error.correction_empty");
      return {
        runId: run.id,
        targetSeqs: [],
        replacements: [rep("ClockAdjusted", run.id, {
          correctionId: id,
          runId: run.id,
          delta: change.delta,
        })],
        policy: "both_sides",
        scope: "public",
      };
    }

    case "restore_card": {
      const log = needLog();
      if ("code" in log) return log;
      const run = runById(state, change.runId);
      if (run === undefined) return no("error.unknown_run");
      const discard = live(state, log, "CardsDiscarded", run.id).findLast((e) =>
        e.payload.cardIds.includes(change.cardId) &&
        e.payload.to === "discard" &&
        (e.payload.reason === "voluntary" || e.payload.reason === "overflow")
      );
      if (discard === undefined) return no("error.correction_no_target");
      const rest = discard.payload.cardIds.filter((c) => c !== change.cardId);
      const left = { ...discard.payload, cardIds: rest };
      return {
        runId: run.id,
        targetSeqs: [discard.seq],
        replacements: rest.length === 0
          ? []
          : [rep("CardsDiscarded", run.id, left)],
        policy: "hider_team",
        scope: "hider_team",
      };
    }

    case "adjust_bonus": {
      const run = runById(state, change.runId);
      if (run === undefined) return no("error.unknown_run");
      if (change.op.type === "revoke") {
        const log = needLog();
        if ("code" in log) return log;
        const op = change.op;
        const award = live(state, log, "BonusAwarded", run.id).findLast((e) =>
          e.payload.awardId === op.awardId
        );
        if (award === undefined) return no("error.correction_no_target");
        return {
          runId: run.id,
          targetSeqs: [award.seq],
          replacements: [],
          policy: "both_sides",
          scope: "public",
        };
      }
      const { source, amount } = change.op;
      if (source.kind === "seventh_seal" || amount.sign <= 0) {
        return no("error.correction_award_invalid");
      }
      return {
        runId: run.id,
        targetSeqs: [],
        replacements: [rep("BonusAwarded", run.id, {
          awardId: `award-${id}`,
          source,
          amount,
        })],
        policy: "both_sides",
        scope: "public",
      };
    }

    case "change_station": {
      const log = needLog();
      if ("code" in log) return log;
      const run = runById(state, change.runId);
      if (run === undefined) return no("error.unknown_run");
      const center = env.centerOf(change.stationId);
      if (center === null) return no("error.unknown_station");
      const zone = live(state, log, "ZoneChanged", run.id)[0];
      const declared = live(state, log, "HiderStationDeclared", run.id)
        .findLast((e) => zone !== undefined && e.seq < zone.seq);
      if (zone === undefined || declared === undefined) {
        return no("error.correction_no_target");
      }
      return {
        runId: run.id,
        targetSeqs: [declared.seq, zone.seq],
        replacements: [
          rep("HiderStationDeclared", run.id, {
            stationId: change.stationId,
            declaredBy: by,
            farFromAnchor: null,
            auditFlagged: null,
            anchorDistanceMeters: null,
          }),
          rep("ZoneChanged", run.id, {
            ...zone.payload,
            stationId: change.stationId,
            center,
            cause: "correction",
          }),
        ],
        policy: "hider_team",
        scope: "hider_team",
      };
    }
  }
}
