// The audit log (01 §8.3): every event a viewer may see, with the superseded
// ones marked, how late offline intents arrived, and the computation next to
// the answer that was sent.
//
// It reads events through the visibility projection, so a viewer gets what the
// stream already gives them: hider-private items appear only after
// `RunRevealed`. Nothing here reads a raw event payload for a viewer.
import { gameVisibility } from "../events.ts";
import type { PlayEvent } from "../run/state.ts";
import {
  NO_REVEALS,
  type ProjectedView,
  type RevealState,
  type Viewer,
} from "../visibility.ts";
import { type Delivery, deliveryOf } from "../delivery/classes.ts";
import type { CorrectionId } from "./state.ts";

export interface AuditEntry {
  seq: number;
  type: string;
  at: Temporal.Instant;
  /** Only in a full view. */
  actor?: PlayEvent["actor"];
  runId?: string;
  view: ProjectedView;
  payload: unknown;
  /** The correction that superseded this event, if one did. */
  supersededBy: CorrectionId | null;
  /** Set when the intent was made on a device before the server got it. */
  delivery: Delivery | null;
}

export interface AuditOptions {
  /**
   * When the device made the intent, by intent id. The server stores it with
   * the intent's outcome (§8.6). Only a delayed delivery is reported.
   */
  sentAt?: (intentId: string) => Temporal.Instant | undefined;
}

/** The ids of the corrections that superseded each event seq. */
function supersessions(
  events: readonly PlayEvent[],
): Map<number, CorrectionId> {
  const out = new Map<number, CorrectionId>();
  for (const e of events) {
    if (e.type !== "CorrectionApplied") continue;
    for (const seq of e.payload.targetSeqs) {
      out.set(seq, e.payload.correctionId);
    }
  }
  return out;
}

export function auditLog(
  events: readonly PlayEvent[],
  viewer: Viewer,
  reveal: RevealState = NO_REVEALS,
  options: AuditOptions = {},
): AuditEntry[] {
  const superseded = supersessions(events);
  const out: AuditEntry[] = [];
  for (const e of events) {
    const view = gameVisibility.project(e, viewer, reveal);
    if (view === null) continue;
    const sentAt = e.intentId === undefined
      ? undefined
      : options.sentAt?.(e.intentId);
    const delivery = sentAt === undefined ? null : deliveryOf(sentAt, e.at);
    out.push({
      seq: view.seq,
      type: view.type,
      at: view.at,
      ...(view.actor === undefined ? {} : { actor: view.actor }),
      ...(view.runId === undefined ? {} : { runId: view.runId }),
      view: view.view,
      payload: view.payload,
      supersededBy: superseded.get(e.seq) ?? null,
      delivery: delivery !== null && delivery.delayed ? delivery : null,
    });
  }
  return out;
}

/** One question: what was computed, what was sent, and the later check. */
export interface AnswerAuditRow {
  questionId: string;
  computations: unknown[];
  sent: unknown | null;
  provenance: unknown | null;
  check: unknown | null;
}

/**
 * Pairs the visible computation, provenance and post-hoc check of each
 * answered question (§8.3). A viewer without access to the hider-private
 * entries gets rows with only `sent`.
 */
export function answerAudit(entries: readonly AuditEntry[]): AnswerAuditRow[] {
  const rows = new Map<string, AnswerAuditRow>();
  const row = (id: string): AnswerAuditRow => {
    let r = rows.get(id);
    if (r === undefined) {
      r = {
        questionId: id,
        computations: [],
        sent: null,
        provenance: null,
        check: null,
      };
      rows.set(id, r);
    }
    return r;
  };
  const applied = new Set(
    entries.filter((e) => e.type === "CorrectionApplied").map((e) =>
      (e.payload as { correctionId: string }).correctionId
    ),
  );
  for (const e of entries) {
    if (e.type === "CorrectionProposed") {
      // An applied correction's replacement is the answer in force.
      const c = e.payload as {
        correctionId: string;
        replacements?: { type: string; payload: { questionId: string } }[];
      };
      for (const r of c.replacements ?? []) {
        if (r.type === "QuestionAnswered" && applied.has(c.correctionId)) {
          row(r.payload.questionId).sent = r.payload;
        }
      }
      continue;
    }
    if (e.supersededBy !== null && e.type !== "QuestionAnswered") continue;
    const p = e.payload as { questionId?: string } | null;
    if (p === null || typeof p.questionId !== "string") continue;
    switch (e.type) {
      case "AnswerComputed":
        row(p.questionId).computations.push(e.payload);
        break;
      case "QuestionAnswered":
        // The answer in force; a superseded one is in the log, not here.
        if (e.supersededBy === null) row(p.questionId).sent = e.payload;
        break;
      case "QuestionAnswerProvenance":
        row(p.questionId).provenance = e.payload;
        break;
      case "AssertedAnswerChecked":
        row(p.questionId).check = e.payload;
        break;
    }
  }
  return [...rows.values()];
}
