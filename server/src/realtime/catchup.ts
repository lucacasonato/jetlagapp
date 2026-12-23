// HTTP side of the streams: catch-up pages (05 §4.4) and the game roles the
// `game` policy needs (05 §4.5). Both come from the same `bindViewer` the
// gateway uses, so a socket and a page never disagree about who sees what.
import { LIMITS, type StreamPage } from "@jetlag/api/realtime";
import type { GameRoles, StreamCatchupService } from "../api/context.ts";
import { problem } from "../api/problems.ts";
import type { StreamStore } from "./streams.ts";
import {
  bindViewer,
  type GameDirectory,
  type MembershipLookup,
  type ViewerBinding,
} from "./viewers.ts";

export interface CatchupOptions {
  games: GameDirectory;
  members: MembershipLookup;
  streams: StreamStore;
}

export class StreamCatchup implements StreamCatchupService {
  readonly #o: CatchupOptions;

  constructor(options: CatchupOptions) {
    this.#o = options;
  }

  async #bind(
    userId: string,
    gameId: string,
  ): Promise<ViewerBinding | null> {
    const feed = await this.#o.games.feed(gameId);
    if (feed === undefined) return null;
    return bindViewer(
      feed.game(),
      this.#o.members.membershipOf(gameId, userId),
    );
  }

  /** For `AccessResolver.gameRoles`. `null` when the user has no access. */
  async gameRoles(userId: string, gameId: string): Promise<GameRoles | null> {
    const binding = await this.#bind(userId, gameId);
    if (binding === null) return null;
    return {
      member: true,
      currentHider: binding.view === "hider_team",
      currentSeeker: binding.view === "seeker_side",
    };
  }

  /**
   * The streams the user reads in a game: the class stream and their own. For
   * the media audience, which follows what the streams hold. `undefined` when
   * the user has no access.
   */
  async streamsOf(
    gameId: string,
    userId: string,
  ): Promise<readonly string[] | undefined> {
    return (await this.#bind(userId, gameId))?.streams;
  }

  async page(input: {
    userId: string;
    gameId: string;
    stream: string;
    from: number;
    limit: number;
  }): Promise<StreamPage> {
    const binding = await this.#bind(input.userId, input.gameId);
    // Only the caller's own streams, whatever name the path carries.
    if (binding === null || !binding.streams.includes(input.stream)) {
      throw problem("auth.forbidden");
    }
    const { streams } = this.#o;
    const head = streams.head(input.gameId, input.stream);
    if (
      input.from > head || head - input.from > LIMITS.maxHttpCatchup ||
      input.from < streams.floor(input.gameId, input.stream)
    ) throw problem("stream.resync_required");
    const items = streams.after(
      input.gameId,
      input.stream,
      input.from,
      input.limit,
    );
    const last = items.at(-1)?.seq ?? input.from;
    return {
      stream: input.stream,
      items,
      head,
      nextFrom: last < head ? last : null,
    };
  }
}
