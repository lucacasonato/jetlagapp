// The game fold of the local store (05 §4.6.2) on the real rules machine.
//
// A viewer's cached stream items are decoded into rules events and folded with
// the same `evolve` the server folds with. The state is therefore what the
// rules say this viewer can know: full and revealed items go through `evolve`,
// redacted ones through `evolveRedacted` (which only learns what they state),
// and nothing the viewer was not sent is invented.
import type { StreamItem } from "@jetlag/api/realtime";
import {
  type DomainEvent,
  type EventActor,
  gameVisibility,
  type Id,
  type PlayEvent,
  type PlayMachine,
  type PlayState,
} from "@jetlag/rules";
import type { GameFold } from "../offline/game-sync.ts";
import {
  effectiveLog,
  isTargetedCorrection,
  withReplacements,
} from "./corrections.ts";
import { evolveHeld, evolveRedacted } from "./redacted.ts";
import { reviveWire } from "./revive.ts";

/** The event types the play machine folds. Others in a stream (chat, markers) are not state. */
export const PLAY_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(gameVisibility.rules),
);

/**
 * A play event, how this viewer was sent it (`StreamItem.view`) and, where the
 * server said so, its position in the game's log (`StreamItem.logSeq`).
 */
export type ViewedPlayEvent = PlayEvent & {
  view: StreamItem["view"];
  logSeq?: number;
};

export interface PlayFoldOptions {
  /** The game's id. */
  game: string;
  /** The state of a game without events, built from the game's frozen room facts. */
  initial: () => PlayState;
  /** The machine to fold with. Only `evolve` is used. */
  machine: Pick<PlayMachine, "evolve">;
}

/** The rules event for a stream item, or `undefined` for an item that is not state. */
export function decodePlayEvent(
  game: string,
  item: StreamItem,
): ViewedPlayEvent | undefined {
  if (!PLAY_EVENT_TYPES.has(item.type)) return undefined;
  const event: DomainEvent = {
    seq: item.seq,
    gameId: game as Id<"Game">,
    type: item.type,
    at: Temporal.Instant.from(item.at),
    // A redacted item does not say who caused it.
    actor: (item.actor ?? "system") as EventActor,
    payload: reviveWire(item.data),
    visibility: "public",
    ...(item.runId === undefined ? {} : { runId: item.runId as Id<"Run"> }),
  };
  return {
    ...event,
    view: item.view,
    ...(item.logSeq === undefined ? {} : { logSeq: item.logSeq }),
  } as ViewedPlayEvent;
}

/** The `GameFold` for `GameSync` and `LocalStore.game`. */
export function playFold(
  options: PlayFoldOptions,
): GameFold<PlayState, ViewedPlayEvent> {
  const { evolve } = options.machine;
  // One item, without any replacements of a correction.
  const evolveItem = (state: PlayState, event: ViewedPlayEvent): PlayState =>
    event.view === "redacted"
      ? evolveRedacted(state, event, evolve)
      : evolveHeld(state, event, evolve);
  // A replacement is folded like any full event.
  const evolveReplacement = (state: PlayState, event: PlayEvent): PlayState =>
    evolveHeld(state, event, evolve);
  return {
    initial: options.initial,
    evolve: (state, event) => {
      const next = evolveItem(state, event);
      // The replacements of a correction are not stream items (01 §8.3).
      return event.type === "CorrectionApplied" && event.view !== "redacted"
        ? withReplacements(state, next, event, evolveReplacement)
        : next;
    },
    decode: (item) => decodePlayEvent(options.game, item),
    // A correction with targets takes events out of the fold, so the fold is
    // done again on the log without them (see `corrections.ts`).
    needsLog: isTargetedCorrection,
    foldLog: (events) =>
      effectiveLog(events).reduce(evolveItem, options.initial()),
  };
}
