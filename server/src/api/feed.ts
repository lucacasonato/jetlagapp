// Handlers for the feed routes (03 §6). The rules live in `@jetlag/rules`
// (`feed/`), the service builds the intents. The Idempotency-Key of the
// request is the intent id, so a retry never posts twice.
import { contract } from "@jetlag/api";
import type { FeedService } from "../feed/service.ts";
import type { ApiContext } from "./context.ts";
import { implementApi } from "./implement.ts";
import { problem } from "./problems.ts";

const os = implementApi(contract);

/** The signed-in user, the intent id and the service. The policy has checked the user. */
function parts(context: ApiContext): {
  userId: string;
  key: string;
  feed: FeedService;
  onReplay: () => void;
} {
  const { principal, services, http } = context;
  if (principal?.kind !== "user") throw problem("server.internal");
  if (services.feed === undefined) throw problem("server.unavailable");
  // The idempotency middleware has already required a valid key on writes.
  return {
    userId: principal.userId,
    key: http.idempotencyKey ?? "",
    feed: services.feed,
    // The game's own record answered: say so, as the shared store would.
    onReplay: () => {
      context.state.replayed = true;
    },
  };
}

export const feedRouter = {
  channels: os.games.feed.channels.handler(async ({ input, context }) => {
    const { userId, feed } = parts(context);
    return { channels: await feed.channels(userId, input.gameId) };
  }),
  history: os.games.feed.history.handler(({ input, context }) => {
    const { userId, feed } = parts(context);
    return feed.history(userId, input.gameId, {
      channel: input.channel,
      before: input.before,
      limit: input.limit,
    });
  }),
  post: os.games.feed.post.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    const { body } = input;
    return feed.post(userId, input.gameId, key, {
      channel: input.channel,
      body: body.kind === "media"
        ? {
          kind: "media",
          mediaIds: body.mediaIds,
          ...(body.caption === undefined ? {} : { caption: body.caption }),
        }
        : body.kind === "location"
        ? {
          kind: "location",
          point: body.point,
          ...(body.label === undefined ? {} : { label: body.label }),
        }
        : body,
      replyTo: input.replyTo,
      mentions: input.mentions,
      overrideSoftBlock: input.overrideSoftBlock,
    }, onReplay);
  }),
  edit: os.games.feed.edit.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    return feed.edit(
      userId,
      input.gameId,
      key,
      input.messageId,
      input.text,
      onReplay,
    );
  }),
  delete: os.games.feed.delete.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    return feed.delete(userId, input.gameId, key, input.messageId, onReplay);
  }),
  react: os.games.feed.react.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    return feed.react(
      userId,
      input.gameId,
      key,
      input.messageId,
      input.emoji,
      input.active,
      onReplay,
    );
  }),
  read: os.games.feed.read.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    return feed.markRead(
      userId,
      input.gameId,
      key,
      input.channel,
      input.upTo,
      onReplay,
    );
  }),
  played: os.games.feed.played.handler(({ input, context }) => {
    const { userId, key, feed, onReplay } = parts(context);
    return feed.markPlayed(
      userId,
      input.gameId,
      key,
      input.messageId,
      onReplay,
    );
  }),
};
