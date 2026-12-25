// What an applied correction adds to a viewer's state (01 §8.3).
//
// The stored stream never holds a correction's replacement events: the server
// folds them in when it re-folds its log after `CorrectionApplied`
// (`refold` in `@jetlag/rules`). A viewer's state has to do the same, or it
// stays stale (a clock adjustment would never count).
//
// A correction that names no events to supersede only adds its replacements,
// right after the `CorrectionApplied` event. That is a step the fold can take
// as it goes, and it is what this file does. A correction with targets also
// takes events out of the fold, and the targets are positions in the game's
// log. The stream items a viewer reads are numbered per stream and carry no
// log position, so the fold cannot tell which of its items a target is. Such a
// correction is left as it was folded (stale), not guessed at.
import type { PlayEvent, PlayState } from "@jetlag/rules";

type Evolve = (state: PlayState, event: PlayEvent) => PlayState;

/** The replacements of an untargeted `CorrectionApplied`, as events, in order. */
export function untargetedReplacements(
  before: PlayState,
  applied: PlayEvent,
): PlayEvent[] {
  if (applied.type !== "CorrectionApplied") return [];
  const { correctionId, targetSeqs } = applied.payload;
  // A redacted copy has no `targetSeqs`: it cannot be told apart from a
  // targeted correction, so it adds nothing.
  if (!Array.isArray(targetSeqs) || targetSeqs.length > 0) return [];
  const record = before.corrections.corrections.find((c) =>
    c.id === correctionId
  );
  // A correction already applied has had its replacements folded (or could
  // not be); a second copy of the item must not add them again.
  if (record === undefined || record.status === "applied") return [];
  return record.replacements.map((draft) =>
    ({
      seq: applied.seq,
      gameId: applied.gameId,
      ...(draft.runId === undefined ? {} : { runId: draft.runId }),
      type: draft.type,
      at: applied.at,
      actor: record.proposedBy,
      payload: draft.payload,
      visibility: "public",
    }) as PlayEvent
  );
}

/**
 * `after` is the state after `applied` was folded, `before` the state it was
 * folded onto. Returns `after` with the correction's replacements folded in.
 */
export function withReplacements(
  before: PlayState,
  after: PlayState,
  applied: PlayEvent,
  evolve: Evolve,
): PlayState {
  let state = after;
  for (const event of untargetedReplacements(before, applied)) {
    state = evolve(state, event);
  }
  return state;
}
