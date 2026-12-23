// Who sees which streams (05 §4.4, §4.5). The server derives this from the
// roster and the current hider team. Nothing a client sends takes part.
import { type GameState, type ProjectedEvent, sideOf } from "@jetlag/rules";
import type { View } from "@jetlag/api/realtime";

/** What a user is allowed to read in one game right now. */
export interface ViewerBinding {
  membership: string;
  view: View;
  /** The class stream first, then the member's own `user_private` stream. */
  streams: readonly [string, string];
}

/** The class stream of a view. The stream names are the actor's `streamKey`s. */
export const classStream = (view: View): string => view;

/**
 * The binding for a membership, or `null` when it has no access: not on the
 * roster, or left the game. Players follow their side (it changes with the
 * hider team, so a new run moves them). Spectators follow the public stream.
 */
export function bindViewer(
  game: GameState,
  membership: string | undefined,
): ViewerBinding | null {
  if (membership === undefined) return null;
  const member = game.config.roster.members.find((m) => m.id === membership);
  if (member === undefined || game.leftMembers.includes(member.id)) return null;
  const view: View = member.role === "spectator" || member.teamId === null
    ? "spectator"
    : sideOf(game, member);
  return {
    membership,
    view,
    streams: [classStream(view), `user_private:${membership}`],
  };
}

/** One committed stream entry, as the actor reports it to subscribers. */
export interface FeedEntry {
  stream: string;
  /** Dense per stream. */
  seq: number;
  event: ProjectedEvent;
}

export interface FeedCommit {
  streams: readonly FeedEntry[];
}

/** What the gateway needs from a game actor. */
export interface GameFeed {
  readonly gameId: string;
  /** The lifecycle state: roster, hider team and who has left. */
  game(): GameState;
  /** Called synchronously after each commit. Returns the unsubscribe function. */
  subscribe(listener: (commit: FeedCommit) => void): () => void;
}

/** Finds the feed of a game. `undefined` when there is no such game. */
export interface GameDirectory {
  feed(gameId: string): Promise<GameFeed | undefined>;
}

/**
 * Which membership a user holds in a game.
 * TODO(SRV-06): backed by `room_members`; until rooms exist the caller brings it.
 */
export interface MembershipLookup {
  membershipOf(gameId: string, userId: string): string | undefined;
}
