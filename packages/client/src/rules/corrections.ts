// What an applied correction adds to a viewer's state (01 §8.3).
//
// The stored stream never holds a correction's replacement events: the server
// folds them in when it re-folds its log after `CorrectionApplied`
// (`refold` in `@jetlag/rules`). A viewer's state has to do the same, or it
// stays stale (a clock adjustment would never count).
//
// Two cases, by whether the correction names events to supersede:
//
//   - Untargeted: the replacements go right after `CorrectionApplied`. The
//     fold takes that step as it goes (`withReplacements`).
//   - Targeted: the targets are positions in the game's log, and the events
//     they name leave the fold. `effectiveLog` does that on the whole log of
//     decoded events with the rules' own `effectiveEvents`, and the fold
//     starts again from it (`GameFold.foldLog`).
//
// A stream item matches a target by `logSeq` (the event's position in the
// game log, set by the server only where the viewer may know it). What each
// viewer can recompute:
//
//   - The hider team has `logSeq` on every item it is sent in full, so it
//     refolds as the server does. Only its redacted items lack one, and no
//     correction kind targets those.
//   - Seekers and spectators have `logSeq` only on items revealed at the end
//     of a run, never on the full items of a live run (the gaps would count
//     the hidden events). A correction of events they cannot match, and any
//     correction they only get as a redacted copy (it has no targets), is left
//     as the stream folded it: stale, with no replacements, not guessed at.
//     Their scores still follow, because the server's rescore sends new
//     `RunScored` items.
//
// A correction is applied whole or not at all: if one target is unknown, none
// is superseded and its replacements are not added, since adding them without
// removing what they replace would count twice.
import type { StreamItem } from "@jetlag/api/realtime";
import { effectiveEvents, type PlayEvent, type PlayState } from "@jetlag/rules";

type Evolve = (state: PlayState, event: PlayEvent) => PlayState;

/** A decoded stream item: how it was sent, and its log position if it has one. */
export type LoggedEvent = PlayEvent & {
  view: StreamItem["view"];
  logSeq?: number;
};

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null
    ? value as Record<string, unknown>
    : {};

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

/**
 * Whether `event` is a correction with targets, which only a re-fold of the
 * whole log can apply. A redacted copy has no targets to look at.
 */
export function isTargetedCorrection(event: LoggedEvent): boolean {
  if (event.type !== "CorrectionApplied" || event.view === "redacted") {
    return false;
  }
  const targets = objectOf(event.payload)["targetSeqs"];
  return Array.isArray(targets) && targets.length > 0;
}

/**
 * The events to fold for `log` (in log order), with every applied
 * correction's supersessions and replacements, as the rules'
 * `effectiveEvents` has them. The replacements come back as full events.
 * Replacements of untargeted corrections are in it as well: fold the result
 * with plain steps, not with `withReplacements`.
 */
export function effectiveLog(log: readonly LoggedEvent[]): LoggedEvent[] {
  // Only a non-redacted item's `logSeq` names an event, the first copy wins.
  const known = new Set<number>();
  const keys = log.map((event, i) => {
    if (
      event.logSeq !== undefined && event.view !== "redacted" &&
      !known.has(event.logSeq)
    ) {
      known.add(event.logSeq);
      return event.logSeq;
    }
    // Targets are positive, so these never match one.
    return -(i + 1);
  });

  // The first copy of an application decides. It must be readable and all its
  // targets must be known, or the correction's replacements are not added.
  const decided = new Set<string>();
  const blocked = new Set<string>();
  const applied = new Map<LoggedEvent, Record<string, unknown>>();
  for (const event of log) {
    if (event.type !== "CorrectionApplied") continue;
    const payload = objectOf(event.payload);
    const id = String(payload["correctionId"]);
    if (decided.has(id)) {
      applied.set(event, { correctionId: `${id}:copy`, targetSeqs: [] });
      continue;
    }
    decided.add(id);
    const targets = payload["targetSeqs"];
    if (
      event.view !== "redacted" && Array.isArray(targets) &&
      targets.every((t) => known.has(t as number))
    ) {
      applied.set(event, { correctionId: id, targetSeqs: targets });
    } else {
      blocked.add(id);
      applied.set(event, { correctionId: id, targetSeqs: [] });
    }
  }

  // What `effectiveEvents` is given: copies with the fields it reads.
  const originals = new Map<PlayEvent, LoggedEvent>();
  const given = log.map((event, i) => {
    let payload: unknown = event.payload;
    if (event.type === "CorrectionApplied") {
      payload = applied.get(event);
    } else if (event.type === "CorrectionProposed") {
      const p = objectOf(event.payload);
      const id = String(p["correctionId"]);
      const replacements = p["replacements"];
      payload = {
        correctionId: id,
        proposedBy: p["proposedBy"],
        replacements: blocked.has(id) || !Array.isArray(replacements)
          ? []
          : replacements,
      };
    }
    const copy = { ...event, seq: keys[i]!, payload } as PlayEvent;
    originals.set(copy, event);
    return copy;
  });

  return effectiveEvents(given).map((event) =>
    originals.get(event) ?? ({ ...event, view: "full" } as LoggedEvent)
  );
}
