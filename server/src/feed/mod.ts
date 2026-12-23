import type { DomainEvent, FeedIntent, Intent, PlayState } from "@jetlag/rules";
import type { GameRuntime } from "../game/runtime.ts";
import { bindViewer } from "../realtime/viewers.ts";
import type { GameDirectory, MembershipLookup } from "../realtime/viewers.ts";
import type { FeedGames } from "./service.ts";

export { FeedReads, StreamMediaAudience } from "./read.ts";
export type { HistoryPage } from "./read.ts";
export { FeedService, problemOfRejection } from "./service.ts";
export type {
  ChannelView,
  FeedGame,
  FeedGames,
  FeedServiceOptions,
  PostBody,
  Receipt,
} from "./service.ts";

/**
 * Connects the feed to the game runtime. `playOf` picks the play state out of
 * the actor's state; `toIntent` is the identity for a machine whose intents
 * include `FeedIntent` (the play machine).
 */
export function runtimeFeedGames<S, I extends Intent, E extends DomainEvent>(
  runtime: Pick<GameRuntime<S, I, E>, "actor">,
  playOf: (state: S) => PlayState,
  toIntent: (intent: FeedIntent) => I,
): FeedGames {
  return {
    async game(gameId) {
      const actor = await runtime.actor(gameId);
      if (actor === undefined) return undefined;
      return {
        state: () => playOf(actor.state),
        submit: (request) =>
          actor.submit({
            intent: toIntent(request.intent),
            userId: request.userId,
            actor: request.actor,
            receivedAt: request.receivedAt,
          }),
      };
    },
  };
}

/**
 * The streams a user reads in a game: the class stream of their side and their
 * own, from the same `bindViewer` the gateway uses. For
 * `StreamMediaAudience`.
 */
export function viewerStreams(
  games: GameDirectory,
  members: MembershipLookup,
): (gameId: string, userId: string) => Promise<readonly string[] | undefined> {
  return async (gameId, userId) => {
    const feed = await games.feed(gameId);
    if (feed === undefined) return undefined;
    const binding = bindViewer(
      feed.game(),
      members.membershipOf(gameId, userId),
    );
    return binding === null ? undefined : binding.streams;
  };
}
