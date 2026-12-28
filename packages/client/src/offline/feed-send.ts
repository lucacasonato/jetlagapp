// Feed writes through the outbox (03 §6, §9.3, 05 §4.2). The server keeps the
// chat intents off `/intents` (it checks files and mentions) and has a route
// for each. A feed record has the intent's name and payload, so it is stored,
// ordered and retried like any other, and this sender picks the route.
//
// A record's id is the `Idempotency-Key`, and the server makes the message id
// `msg_<key>` from it, so the screen knows the id of a message it has only
// queued. A "send anyway" after a soft block is a new record with a new key:
// the old key would only repeat the refusal.
import type { Api } from "../http.ts";
import { ApiProblemError } from "../problems.ts";
import {
  LocalFileLost,
  MediaFileError,
  TransferError,
} from "./media-errors.ts";
import { classifyFailure } from "./outbox.ts";
import type { JsonValue } from "./durable.ts";
import type { Send, SendContext, SendResult } from "./outbox.ts";

/** The routes of `api.games.feed` the sender calls. */
export type FeedRoutes = Pick<
  Api["games"]["feed"],
  "post" | "edit" | "delete" | "react" | "read" | "played"
>;

/** The intent types that go to the feed routes. */
export const FEED_SEND_TYPES: ReadonlySet<string> = new Set([
  "PostMessage",
  "EditMessage",
  "DeleteMessage",
  "AddReaction",
  "RemoveReaction",
  "MarkChannelRead",
  "MarkVoicePlayed",
]);

export const isFeedSendType = (type: string): boolean =>
  FEED_SEND_TYPES.has(type);

/** A file on this device that a message holds until it is uploaded. */
export interface LocalMedia {
  /** The bridge's local id of the file. */
  readonly id: string;
  readonly kind: "image" | "video" | "audio";
}

/** Uploads the files of a message. It is the app's, because it needs the bridge. */
export interface FeedMedia {
  /**
   * Resolves to the server's media ids, in the order of `files`, once every
   * file is in the bucket and committed. Throws a `MediaFileError` that names
   * the file, whose `cause` is `ApiProblemError` for a refusal,
   * `LocalFileLost` when the device no longer has the file or cannot read it,
   * `TransferError` when the bucket did not take it, anything else for "no
   * answer".
   */
  upload(
    gameId: string,
    files: readonly LocalMedia[],
    context: SendContext,
  ): Promise<string[]>;
}

export { LocalFileLost, MediaFileError, TransferError };

type Json = { readonly [key: string]: JsonValue };

const asObject = (value: JsonValue): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Json
    : undefined;

const BAD_REQUEST: SendResult = {
  ok: false,
  problem: { code: "request.invalid", params: {} },
};

/** The code of a message one of whose files can't be sent (03 §9.6). */
export const MEDIA_UNAVAILABLE = "feed.media_unavailable";

function receipt(done: { receivedAt: string }): SendResult {
  return { ok: true, receivedAt: Temporal.Instant.from(done.receivedAt) };
}

/**
 * The outbox's `send` for feed records. A record whose payload does not have
 * the shape its type needs ends as rejected: nothing can make it right later.
 */
export function feedIntentSender(
  routes: FeedRoutes,
  media?: FeedMedia,
): Send {
  return async (record, context) => {
    const gameId = record.game;
    const payload = asObject(record.payload);
    if (gameId === null || payload === undefined) return BAD_REQUEST;
    const call = {
      context: { idempotencyKey: context.idempotencyKey },
      signal: context.signal,
    };
    const text = (name: string): string | undefined => {
      const value = payload[name];
      return typeof value === "string" ? value : undefined;
    };
    switch (record.type) {
      case "PostMessage": {
        const channel = text("channel");
        const body = asObject(payload["body"] ?? null);
        if (channel === undefined || body === undefined) return BAD_REQUEST;
        const wire = await wireBody(gameId, body, media, context);
        if (wire === "bad") return BAD_REQUEST;
        if ("refused" in wire) return wire.refused;
        const replyTo = text("replyTo");
        const mentions = payload["mentions"];
        return receipt(
          await routes.post({
            gameId,
            channel,
            body: wire,
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(Array.isArray(mentions)
              ? { mentions: mentions.filter((m) => typeof m === "string") }
              : {}),
            ...(payload["overrideSoftBlock"] === true
              ? { overrideSoftBlock: true }
              : {}),
          }, call),
        );
      }
      case "EditMessage": {
        const messageId = text("messageId");
        const edited = text("text");
        if (messageId === undefined || edited === undefined) {
          return BAD_REQUEST;
        }
        return receipt(
          await routes.edit({ gameId, messageId, text: edited }, call),
        );
      }
      case "DeleteMessage": {
        const messageId = text("messageId");
        if (messageId === undefined) return BAD_REQUEST;
        return receipt(await routes.delete({ gameId, messageId }, call));
      }
      case "AddReaction":
      case "RemoveReaction": {
        const messageId = text("messageId");
        const emoji = text("emoji");
        if (messageId === undefined || emoji === undefined) {
          return BAD_REQUEST;
        }
        return receipt(
          await routes.react({
            gameId,
            messageId,
            emoji,
            active: record.type === "AddReaction",
          }, call),
        );
      }
      case "MarkChannelRead": {
        const channel = text("channel");
        const upTo = text("upTo");
        if (channel === undefined || upTo === undefined) return BAD_REQUEST;
        return receipt(await routes.read({ gameId, channel, upTo }, call));
      }
      case "MarkVoicePlayed": {
        const messageId = text("messageId");
        if (messageId === undefined) return BAD_REQUEST;
        return receipt(await routes.played({ gameId, messageId }, call));
      }
      default:
        return BAD_REQUEST;
    }
  };
}

type WireBody = Parameters<FeedRoutes["post"]>[0]["body"];

/**
 * The body the post route takes. Text and location go as they are. A media or
 * voice message holds local files in the record; they are uploaded first and
 * the body names the media ids.
 */
async function wireBody(
  gameId: string,
  body: Json,
  media: FeedMedia | undefined,
  context: SendContext,
): Promise<WireBody | "bad" | { refused: SendResult }> {
  const kind = body["kind"];
  if (kind === "text") {
    return typeof body["text"] === "string"
      ? { kind: "text", text: body["text"] }
      : "bad";
  }
  if (kind === "location") {
    const point = asObject(body["point"] ?? null);
    const lat = point?.["lat"];
    const lon = point?.["lon"];
    if (typeof lat !== "number" || typeof lon !== "number") return "bad";
    return {
      kind: "location",
      point: { lat, lon },
      ...(typeof body["label"] === "string" ? { label: body["label"] } : {}),
    };
  }
  if (kind !== "media" && kind !== "voice") return "bad";
  if (media === undefined) return "bad";
  const files = (kind === "voice" ? [body["file"]] : body["files"]) as
    | JsonValue
    | undefined;
  const list = Array.isArray(files) ? files : [];
  const local: LocalMedia[] = [];
  for (const item of list) {
    const file = asObject(item ?? null);
    const id = file?.["id"];
    const fileKind = file?.["kind"];
    if (
      typeof id !== "string" ||
      (fileKind !== "image" && fileKind !== "video" && fileKind !== "audio")
    ) return "bad";
    local.push({ id, kind: fileKind });
  }
  if (local.length === 0) return "bad";
  let ids: string[];
  try {
    ids = await media.upload(gameId, local, context);
  } catch (error) {
    const refused = refusalOf(error);
    if (refused !== undefined) return { refused };
    throw unwrap(error);
  }
  if (kind === "voice") {
    const duration = body["duration"];
    const mediaId = ids[0];
    if (typeof duration !== "string" || mediaId === undefined) return "bad";
    return { kind: "voice", mediaId, duration: duration as never };
  }
  const caption = body["caption"];
  return {
    kind: "media",
    mediaIds: ids,
    ...(typeof caption === "string" && caption !== "" ? { caption } : {}),
  };
}

/** Sends feed records to the feed routes and everything else with `game`. */
export function withFeed(game: Send, feed: Send): Send {
  return (record, context) =>
    isFeedSendType(record.type) ? feed(record, context) : game(record, context);
}

/**
 * A file that can never go as it is ends the message as rejected, with the
 * local id of the file in `params.file`: the device lost it or cannot read
 * it, or the server refused it (its type, its size). The screen offers to add
 * it again, to send without it, or to discard the message.
 */
function refusalOf(error: unknown): SendResult | undefined {
  const fileId = error instanceof MediaFileError ? error.fileId : undefined;
  const cause = error instanceof MediaFileError ? error.cause : error;
  const file: Record<string, string> = fileId === undefined
    ? {}
    : { file: fileId };
  if (cause instanceof LocalFileLost) {
    return { ok: false, problem: { code: MEDIA_UNAVAILABLE, params: file } };
  }
  if (cause instanceof ApiProblemError) {
    const failure = classifyFailure(cause);
    if (failure.kind === "rejected") {
      return {
        ok: false,
        problem: {
          code: failure.problem.code,
          params: { ...failure.problem.params, ...file },
        },
      };
    }
  }
  return undefined;
}

/** What the outbox sorts: the cause, with the file's id on a transfer failure. */
function unwrap(error: unknown): unknown {
  if (!(error instanceof MediaFileError)) return error;
  const cause = error.cause;
  if (cause instanceof TransferError && cause.fileId === undefined) {
    return new TransferError(cause.problemCode, {
      cause,
      fileId: error.fileId,
    });
  }
  return cause;
}
