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
import { withReplacements } from "./corrections.ts";
import { evolveHeld, evolveRedacted } from "./redacted.ts";
import { reviveWire } from "./revive.ts";

/** The event types the play machine folds. Others in a stream (chat, markers) are not state. */
export const PLAY_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(gameVisibility.rules),
);

/** A play event and how this viewer was sent it (`StreamItem.view`). */
export type ViewedPlayEvent = PlayEvent & { view: StreamItem["view"] };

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
  return { ...event, view: item.view } as ViewedPlayEvent;
}

/** The `GameFold` for `GameSync` and `LocalStore.game`. */
export function playFold(
  options: PlayFoldOptions,
): GameFold<PlayState, ViewedPlayEvent> {
  const { evolve } = options.machine;
  return {
    initial: options.initial,
    evolve: (state, event) => {
      if (event.view === "redacted") {
        return evolveRedacted(state, event, evolve);
      }
      const next = evolveHeld(state, event, evolve);
      // The replacements of a correction are not stream items (01 §8.3).
      return event.type === "CorrectionApplied"
        ? withReplacements(state, next, event, evolve)
        : next;
    },
    decode: (item) => decodePlayEvent(options.game, item),
  };
}
