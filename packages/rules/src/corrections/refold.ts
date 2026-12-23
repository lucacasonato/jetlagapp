// Re-folding a stream with its corrections (01 §2.1, §8.3).
//
// The stored stream never changes. `effectiveEvents` is the stream a fold
// should see: superseded events are left out, and each correction's
// replacements stand where its first target stood (or right after
// `CorrectionApplied` when it has no target). A replacement is stamped with
// the `at` of that target, so a corrected answer still counts as sent when it
// was sent. Correction and dispute events are never superseded, so the ledger
// is the same in every fold.
//
// The server calls `refold` whenever a step emitted `CorrectionApplied`, then
// sends the `RescoreRuns` system intent on the new state.
import type { DomainEvent, Id, Machine } from "../harness.ts";
import type { ReplacementDraft } from "./state.ts";

interface Proposed {
  proposedBy: Id<"Membership">;
  replacements: readonly ReplacementDraft[];
}

interface Applied {
  correctionId: string;
  targetSeqs: readonly number[];
}

/** An applied correction's replacements, as events. */
function expand(
  proposal: Proposed,
  applied: DomainEvent,
  anchor: DomainEvent | undefined,
): DomainEvent[] {
  return proposal.replacements.map((draft) => ({
    seq: applied.seq,
    gameId: applied.gameId,
    ...(draft.runId === undefined ? {} : { runId: draft.runId }),
    type: draft.type,
    at: anchor?.at ?? applied.at,
    actor: anchor?.actor ?? proposal.proposedBy,
    payload: draft.payload,
    visibility: "public",
  }));
}

/**
 * The events a fold sees, in fold order. `events` is the whole stream in seq
 * order. Superseded events are dropped whether or not their rows carry
 * `supersededBy`.
 */
export function effectiveEvents<E extends DomainEvent>(
  events: readonly E[],
): E[] {
  const proposals = new Map<string, Proposed>();
  const applied: { event: E; payload: Applied }[] = [];
  const superseded = new Set<number>();
  for (const e of events) {
    if (e.type === "CorrectionProposed") {
      const p = e.payload as { correctionId: string } & Proposed;
      proposals.set(p.correctionId, p);
    } else if (e.type === "CorrectionApplied") {
      const p = e.payload as Applied;
      applied.push({ event: e, payload: p });
      for (const seq of p.targetSeqs) superseded.add(seq);
    }
  }
  if (applied.length === 0) return [...events];

  const bySeq = new Map(events.map((e) => [e.seq, e]));
  // Replacements go where the first target stood, else after the applied event.
  const at = new Map<number, E[]>();
  for (const { event, payload } of applied) {
    const proposal = proposals.get(payload.correctionId);
    if (proposal === undefined) continue;
    const first = payload.targetSeqs.length === 0
      ? undefined
      : Math.min(...payload.targetSeqs);
    const anchor = first === undefined ? undefined : bySeq.get(first);
    const key = anchor === undefined ? event.seq : anchor.seq;
    const list = at.get(key) ?? [];
    list.push(...(expand(proposal, event, anchor) as E[]));
    at.set(key, list);
  }

  const out: E[] = [];
  for (const e of events) {
    const inserted = at.get(e.seq);
    if (superseded.has(e.seq)) {
      if (inserted !== undefined) out.push(...inserted);
      continue;
    }
    out.push(e);
    // Insertions anchored on a correction event itself (no targets).
    if (inserted !== undefined && e.type === "CorrectionApplied") {
      out.push(...inserted);
    }
  }
  return out;
}

/** State after the whole stream with its corrections applied. */
export function refold<S, E extends DomainEvent>(
  machine: Pick<Machine<S, never, E>, "evolve">,
  initial: S,
  events: readonly E[],
): S {
  let state = initial;
  for (const event of effectiveEvents(events)) {
    state = machine.evolve(state, event);
  }
  return state;
}
