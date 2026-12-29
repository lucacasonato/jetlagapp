// What the Feed tab shows, derived from the viewer's cached stream items and
// the outbox (03 §6, §9.3, §9.9). Pure functions: items, records and a clock
// go in, plain data comes out, so every state is tested without a browser.
//
// Chat lives in the game's event log. The stream items of a viewer hold every
// message the viewer may read, with its text tree, and the edits, reactions
// and markers that follow it. This module folds them, lays the viewer's own
// undelivered records over the result (a queued message is a bubble with a
// dashed outline, a queued reaction is already on its message), and orders
// messages, system lines and cards by the server's time.
import type { StreamItem } from "@jetlag/api/realtime";
import type { OutboxRecord } from "@jetlag/client";
import {
  activePlayers,
  activeRun,
  parseMarkdown,
  plainText,
  type PlayState,
} from "@jetlag/rules";
import type {
  CatchUpCount,
  DeliveryInfo,
  FeedAuthor,
  FeedItem,
  MediaThumb,
  MessageItem,
  PendingIntent,
  Reaction,
  ReplyPreview,
  RichBlock,
  SystemEventKind,
  SystemItem,
  TextContent,
  UploadInfo,
  UserText,
} from "@jetlag/ui";
import { ref } from "../screens.ts";
import { BUBBLE_WIDTH, GRID_WIDTH } from "./media-variants.ts";
import { userText } from "./user-text.ts";

// -- the chat log -------------------------------------------------------------

export interface RichText {
  readonly text: string;
  readonly blocks: readonly RichBlock[];
}

export type ChatBody =
  | ({ readonly kind: "text" } & RichText)
  | {
    readonly kind: "media";
    readonly items: readonly {
      readonly mediaId: string;
      readonly kind: "image" | "video";
    }[];
    readonly caption: RichText | null;
  }
  | {
    readonly kind: "voice";
    readonly mediaId: string;
    readonly duration: Temporal.Duration;
  }
  | {
    readonly kind: "location";
    readonly point: { readonly lat: number; readonly lon: number };
    readonly label: string | null;
  };

export interface ChatMessage {
  readonly id: string;
  /** Where the log has it: events of one instant keep their order. */
  readonly rank: number;
  readonly channel: string;
  readonly author: string;
  readonly at: Temporal.Instant;
  readonly body: ChatBody;
  readonly replyTo: string | null;
  readonly edited: boolean;
  readonly deleted: boolean;
  /** Emoji to the members who reacted, in the order they did. */
  readonly reactions: ReadonlyMap<string, readonly string[]>;
  readonly playedBy: readonly string[];
}

/** What the media worker made of a file (`MediaReady`). */
export interface MediaFacts {
  readonly width: number | null;
  readonly height: number | null;
  readonly duration: Temporal.Duration | null;
  readonly waveform: readonly number[] | null;
}

export interface ChatLog {
  /** In the order of the log. */
  readonly messages: readonly ChatMessage[];
  readonly byId: ReadonlyMap<string, ChatMessage>;
  readonly media: ReadonlyMap<string, MediaFacts>;
}

export const CHAT_TYPES: ReadonlySet<string> = new Set([
  "MessagePosted",
  "MessageEdited",
  "MessageDeleted",
  "ReactionAdded",
  "ReactionRemoved",
  "VoicePlayed",
  "MediaReady",
]);

type Json = Record<string, unknown>;

const object = (value: unknown): Json | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Json
    : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

function richText(value: unknown): RichText | null {
  const data = object(value);
  if (data === undefined || typeof data["text"] !== "string") return null;
  return {
    text: data["text"],
    blocks: Array.isArray(data["blocks"]) ? data["blocks"] as RichBlock[] : [],
  };
}

function bodyOf(value: unknown): ChatBody | undefined {
  const data = object(value);
  if (data === undefined) return undefined;
  switch (data["kind"]) {
    case "text": {
      const text = richText(data);
      return text === null ? undefined : { kind: "text", ...text };
    }
    case "media": {
      const items = Array.isArray(data["items"])
        ? data["items"].flatMap((raw) => {
          const item = object(raw);
          const mediaId = str(item?.["mediaId"]);
          const kind = item?.["kind"];
          return mediaId !== undefined && (kind === "image" || kind === "video")
            ? [{ mediaId, kind: kind as "image" | "video" }]
            : [];
        })
        : [];
      return {
        kind: "media",
        items,
        caption: data["caption"] === null ? null : richText(data["caption"]),
      };
    }
    case "voice": {
      const mediaId = str(data["mediaId"]);
      const duration = str(data["duration"]);
      return mediaId === undefined || duration === undefined ? undefined : {
        kind: "voice",
        mediaId,
        duration: Temporal.Duration.from(duration),
      };
    }
    case "location": {
      const point = object(data["point"]);
      const lat = point?.["lat"];
      const lon = point?.["lon"];
      return typeof lat === "number" && typeof lon === "number"
        ? {
          kind: "location",
          point: { lat, lon },
          label: str(data["label"]) ?? null,
        }
        : undefined;
    }
    default:
      return undefined;
  }
}

interface Draft {
  id: string;
  rank: number;
  channel: string;
  author: string;
  at: Temporal.Instant;
  body: ChatBody;
  replyTo: string | null;
  edited: boolean;
  deleted: boolean;
  reactions: Map<string, string[]>;
  playedBy: string[];
}

/** Folds the chat events of a viewer's stream items. Other items are skipped. */
export function parseChat(items: readonly StreamItem[]): ChatLog {
  const drafts = new Map<string, Draft>();
  const order: Draft[] = [];
  const media = new Map<string, MediaFacts>();
  for (const [rank, item] of items.entries()) {
    if (!CHAT_TYPES.has(item.type)) continue;
    const data = object(item.data);
    if (data === undefined) continue;
    const messageId = str(data["messageId"]);
    const draft = messageId === undefined ? undefined : drafts.get(messageId);
    switch (item.type) {
      case "MessagePosted": {
        const channel = str(data["channel"]);
        const author = str(data["author"]);
        const body = bodyOf(data["body"]);
        if (
          messageId === undefined || channel === undefined ||
          author === undefined || body === undefined || draft !== undefined
        ) break;
        const created: Draft = {
          id: messageId,
          rank,
          channel,
          author,
          at: Temporal.Instant.from(item.at),
          body,
          replyTo: str(data["replyTo"]) ?? null,
          edited: false,
          deleted: false,
          reactions: new Map(),
          playedBy: [],
        };
        drafts.set(messageId, created);
        order.push(created);
        break;
      }
      case "MessageEdited": {
        if (draft === undefined || draft.deleted) break;
        const edit = object(data["body"]);
        const text = richText(edit);
        if (edit?.["kind"] === "text" && text !== null) {
          if (draft.body.kind === "text") {
            draft.body = { kind: "text", ...text };
            draft.edited = true;
          }
        } else if (edit?.["kind"] === "media" && draft.body.kind === "media") {
          draft.body = {
            ...draft.body,
            caption: edit["caption"] === null
              ? null
              : richText(edit["caption"]),
          };
          draft.edited = true;
        }
        break;
      }
      case "MessageDeleted":
        if (draft !== undefined) draft.deleted = true;
        break;
      case "ReactionAdded":
      case "ReactionRemoved": {
        const emoji = str(data["emoji"]);
        const by = str(data["by"]);
        if (draft === undefined || emoji === undefined || by === undefined) {
          break;
        }
        const now = draft.reactions.get(emoji) ?? [];
        if (item.type === "ReactionAdded") {
          if (!now.includes(by)) draft.reactions.set(emoji, [...now, by]);
        } else {
          const left = now.filter((m) => m !== by);
          if (left.length === 0) draft.reactions.delete(emoji);
          else draft.reactions.set(emoji, left);
        }
        break;
      }
      case "VoicePlayed": {
        const by = str(data["by"]);
        if (
          draft !== undefined && by !== undefined &&
          !draft.playedBy.includes(by)
        ) {
          draft.playedBy.push(by);
        }
        break;
      }
      case "MediaReady": {
        const mediaId = str(data["mediaId"]);
        if (mediaId === undefined) break;
        const duration = str(data["duration"]);
        media.set(mediaId, {
          width: typeof data["width"] === "number" ? data["width"] : null,
          height: typeof data["height"] === "number" ? data["height"] : null,
          duration: duration === undefined
            ? null
            : Temporal.Duration.from(duration),
          waveform: Array.isArray(data["waveform"])
            ? data["waveform"] as number[]
            : null,
        });
        break;
      }
    }
  }
  const messages: ChatMessage[] = order.map((d) => d);
  return {
    messages,
    byId: new Map(messages.map((m) => [m.id, m])),
    media,
  };
}

// -- the viewer's own undelivered records ------------------------------------

/** The message id the server makes from a record's key. */
export const messageIdOf = (requestId: string): string => `msg_${requestId}`;

const FEED_TYPES = new Set([
  "PostMessage",
  "EditMessage",
  "DeleteMessage",
  "AddReaction",
  "RemoveReaction",
]);

/** A record a person sees as something they did in a channel. */
export const isFeedRecord = (record: OutboxRecord): boolean =>
  FEED_TYPES.has(record.type);

/** The markers are not shown anywhere: nobody needs to wait for them. */
export const isMarkerRecord = (record: OutboxRecord): boolean =>
  record.type === "MarkChannelRead" || record.type === "MarkVoicePlayed";

export function richTextOf(source: string): RichText {
  const parsed = parseMarkdown(source);
  if (parsed.ok) {
    return { text: parsed.text, blocks: parsed.blocks as RichBlock[] };
  }
  // The server decides what is allowed; until it does, the words show as typed.
  return {
    text: source,
    blocks: [{ t: "p", c: [{ t: "text", v: source }] }],
  };
}

const obj = (value: unknown): Json => object(value) ?? {};

/** The local files a queued message holds, in order. */
export function localFilesOf(
  record: OutboxRecord,
): readonly { id: string; kind: string }[] {
  const body = obj(obj(record.payload)["body"]);
  const list = body["kind"] === "voice" ? [body["file"]] : body["files"];
  return Array.isArray(list)
    ? list.flatMap((raw) => {
      const file = object(raw);
      const id = str(file?.["id"]);
      const kind = str(file?.["kind"]);
      return id !== undefined && kind !== undefined ? [{ id, kind }] : [];
    })
    : [];
}

function pendingBody(record: OutboxRecord): ChatBody | undefined {
  const body = obj(obj(record.payload)["body"]);
  switch (body["kind"]) {
    case "text":
      return typeof body["text"] === "string"
        ? { kind: "text", ...richTextOf(body["text"]) }
        : undefined;
    case "media": {
      const files = localFilesOf(record);
      return {
        kind: "media",
        items: files.map((f) => ({
          mediaId: f.id,
          kind: f.kind === "video" ? "video" as const : "image" as const,
        })),
        caption: typeof body["caption"] === "string" && body["caption"] !== ""
          ? richTextOf(body["caption"])
          : null,
      };
    }
    case "voice": {
      const file = localFilesOf(record)[0];
      const duration = str(body["duration"]);
      return file === undefined || duration === undefined ? undefined : {
        kind: "voice",
        mediaId: file.id,
        duration: Temporal.Duration.from(duration),
      };
    }
    case "location": {
      const point = obj(body["point"]);
      return typeof point["lat"] === "number" &&
          typeof point["lon"] === "number"
        ? {
          kind: "location",
          point: { lat: point["lat"], lon: point["lon"] },
          label: str(body["label"]) ?? null,
        }
        : undefined;
    }
    default:
      return undefined;
  }
}

/** A record as one `DeliveryStatus` reads it. */
export function deliveryOf(record: OutboxRecord): DeliveryInfo {
  const queuedAt = Temporal.Instant.from(record.createdAt);
  switch (record.status) {
    case "queued":
      return { state: "queued", queuedAt, attempts: record.attempts };
    case "sending":
    case "courier":
      return { state: "sending", queuedAt, attempts: record.attempts };
    case "delivered":
      return {
        state: "delivered",
        queuedAt,
        ...(record.receivedAt === undefined
          ? {}
          : { deliveredAt: Temporal.Instant.from(record.receivedAt) }),
      };
    case "rejected":
      return {
        state: "failed",
        queuedAt,
        problem: fileFailureOf(record) === undefined
          ? problemRef(record.problem?.code, record.problem?.params ?? {})
          : ref("feed.delivery.fileFailed"),
      };
  }
}

/** Refusals that are about a file of the message, not the message. */
const FILE_CODES = new Set([
  "feed.media_unavailable",
  "feed.upload_failed",
  "media.type_not_allowed",
  "media.too_large",
  "media.size_mismatch",
  "media.hash_mismatch",
]);

/** A message given up because one of its files can't be sent as it is. */
export interface FileFailure {
  /** The local id of that file, when it is known. */
  readonly file: string | undefined;
  readonly kind: "image" | "video" | "audio" | undefined;
  /**
   * Whether the message makes sense without it: it has words, or another
   * file. A voice message is only its file.
   */
  readonly canSendWithout: boolean;
}

/**
 * Whether a refused post failed for one of its files, and which: the local
 * file is gone or unreadable, the server refused the file (its type or size,
 * or it could not be processed), or its upload ran out of tries.
 */
export function fileFailureOf(record: OutboxRecord): FileFailure | undefined {
  if (record.type !== "PostMessage" || record.status !== "rejected") {
    return undefined;
  }
  const files = localFilesOf(record);
  if (files.length === 0) return undefined;
  const named = record.problem?.params["file"];
  const code = record.problem?.code;
  if (
    typeof named !== "string" && (code === undefined || !FILE_CODES.has(code))
  ) {
    return undefined;
  }
  const failed = files.find((f) => f.id === named) ??
    (files.length === 1 ? files[0] : undefined);
  const body = obj(obj(record.payload)["body"]);
  const caption = typeof body["caption"] === "string" ? body["caption"] : "";
  const kind = failed?.kind;
  return {
    file: failed?.id,
    kind: kind === "image" || kind === "video" || kind === "audio"
      ? kind
      : undefined,
    canSendWithout: body["kind"] === "media" && failed !== undefined &&
      (files.length > 1 || caption.trim() !== ""),
  };
}

/** The codes of the feed and media routes that have a message of their own. */
const PROBLEM_CODES = new Set([
  "feed.not_a_member",
  "feed.read_only",
  "feed.unavailable",
  "feed.channel_unknown",
  "feed.channel_forbidden",
  "feed.message_unknown",
  "feed.not_author",
  "feed.message_deleted",
  "feed.not_editable",
  "feed.edit_window_over",
  "feed.soft_block",
  "feed.hider_location_private",
  "feed.reply_unknown",
  "feed.mentions_invalid",
  "feed.text_empty",
  "feed.text_too_long",
  "feed.text_invalid",
  "feed.text_html",
  "feed.text_too_complex",
  "feed.link_unsafe",
  "feed.media_count",
  "feed.media_duplicate",
  "feed.media_unavailable",
  "feed.upload_failed",
  "feed.voice_duration",
  "feed.location_invalid",
  "feed.location_label_invalid",
  "media.type_not_allowed",
  "media.too_large",
  "media.unavailable",
]);

export function problemRef(
  code: string | undefined,
  params: Record<string, string | number | boolean>,
): ReturnType<typeof ref> {
  // Only the codes above have a message; anything else says "not accepted".
  return code !== undefined && PROBLEM_CODES.has(code)
    ? ref(`error.${code}`, params)
    : ref("feed.delivery.failedDefault");
}

export function isSoftBlock(record: OutboxRecord): boolean {
  return record.status === "rejected" &&
    record.problem?.code === "feed.soft_block";
}

interface Edits {
  text: Map<string, string>;
  deleted: Set<string>;
  /** Emoji toggles in order: `+` adds, `-` removes. */
  reactions: Map<string, { emoji: string; on: boolean }[]>;
  posts: OutboxRecord[];
}

function editsOf(records: readonly OutboxRecord[]): Edits {
  const edits: Edits = {
    text: new Map(),
    deleted: new Set(),
    reactions: new Map(),
    posts: [],
  };
  for (const record of records) {
    // A refusal rolls the change back (03 §9.9). Only a message is kept to say so.
    if (record.status === "rejected" && record.type !== "PostMessage") continue;
    const payload = obj(record.payload);
    const messageId = str(payload["messageId"]);
    switch (record.type) {
      case "PostMessage":
        edits.posts.push(record);
        break;
      case "EditMessage":
        if (messageId !== undefined && typeof payload["text"] === "string") {
          edits.text.set(messageId, payload["text"]);
        }
        break;
      case "DeleteMessage":
        if (messageId !== undefined) edits.deleted.add(messageId);
        break;
      case "AddReaction":
      case "RemoveReaction": {
        const emoji = str(payload["emoji"]);
        if (messageId === undefined || emoji === undefined) break;
        const list = edits.reactions.get(messageId) ?? [];
        list.push({ emoji, on: record.type === "AddReaction" });
        edits.reactions.set(messageId, list);
        break;
      }
    }
  }
  return edits;
}

/** A message as the viewer sees it: the log's, with their own records on top. */
export interface ShownMessage extends ChatMessage {
  /** `undefined` once delivered and in the log, or for another member's. */
  readonly delivery?: DeliveryInfo | undefined;
  /** The outbox record behind an undelivered message. */
  readonly requestId?: string | undefined;
  /** The message is in the outbox: the record may not have gone out yet. */
  readonly local: boolean;
  /** A message the viewer's own change to is still on its way. */
  readonly unsettled: boolean;
  /**
   * Set on a post the log does not have yet: its place in this device's
   * outbox. Such posts are shown after every message of the log, in this
   * order, which is where the server will put them.
   */
  readonly queuedOrder?: number | undefined;
  /** The local id of the file a refused post failed for. */
  readonly failedFile?: string | undefined;
}

/**
 * Logged messages by time; posts the log does not have yet after all of them,
 * in the order they were written. The server puts an accepted post after
 * everything it has, so a post stays where it is when it is confirmed.
 */
export function compareShown(
  a: { at: Temporal.Instant; queuedOrder?: number | undefined },
  b: { at: Temporal.Instant; queuedOrder?: number | undefined },
): number {
  const aQueued = a.queuedOrder !== undefined;
  const bQueued = b.queuedOrder !== undefined;
  if (aQueued !== bQueued) return aQueued ? 1 : -1;
  if (aQueued && bQueued) return a.queuedOrder! - b.queuedOrder!;
  return Temporal.Instant.compare(a.at, b.at);
}

/**
 * The messages of the log with the viewer's undelivered records laid over
 * them: their posts (a record whose message the log has already is the log's),
 * edits, deletes and reactions.
 */
export function shownMessages(
  log: ChatLog,
  records: readonly OutboxRecord[],
  viewer: string,
): ShownMessage[] {
  const edits = editsOf(records);
  const out: ShownMessage[] = [];
  const pendingKeys = new Set(
    records.filter((r) => r.status !== "rejected").map((r) => r.requestId),
  );
  for (const message of log.messages) {
    let body = message.body;
    let edited = message.edited;
    const edit = edits.text.get(message.id);
    if (edit !== undefined && message.author === viewer && !message.deleted) {
      const text = richTextOf(edit);
      if (body.kind === "text") {
        body = { kind: "text", ...text };
        edited = true;
      } else if (body.kind === "media") {
        body = { ...body, caption: edit === "" ? null : text };
        edited = true;
      }
    }
    const reactions = new Map(message.reactions);
    const toggles = edits.reactions.get(message.id) ?? [];
    for (const { emoji, on } of toggles) {
      const now = reactions.get(emoji) ?? [];
      if (on && !now.includes(viewer)) reactions.set(emoji, [...now, viewer]);
      if (!on) {
        const left = now.filter((m) => m !== viewer);
        if (left.length === 0) reactions.delete(emoji);
        else reactions.set(emoji, left);
      }
    }
    const own = message.author === viewer;
    const mine = records.find((r) =>
      r.type === "PostMessage" && messageIdOf(r.requestId) === message.id
    );
    out.push({
      ...message,
      body,
      edited,
      reactions,
      deleted: message.deleted || (own && edits.deleted.has(message.id)),
      local: mine !== undefined,
      unsettled: toggles.length > 0 || edit !== undefined ||
        edits.deleted.has(message.id),
      ...(mine === undefined || mine.status === "delivered" ? {} : {
        delivery: deliveryOf(mine),
        requestId: mine.requestId,
      }),
    });
  }
  // Messages the log does not have yet.
  for (const record of edits.posts) {
    const id = messageIdOf(record.requestId);
    if (log.byId.has(id)) continue;
    // Delivered, and its events came in: the message is the server's, and the
    // log is where it lives. A log that lacks it has left it out of this
    // device's history; it is not a send still on its way, to be put at the
    // bottom.
    if (record.status === "delivered" && record.confirmed === true) continue;
    const payload = obj(record.payload);
    const body = pendingBody(record);
    const channel = str(payload["channel"]);
    if (body === undefined || channel === undefined) continue;
    const replyTo = str(payload["replyTo"]) ?? null;
    out.push({
      id,
      // After everything the log has.
      rank: Number.MAX_SAFE_INTEGER,
      channel,
      author: viewer,
      // Where it will land when the server says: the time the viewer wrote it.
      at: Temporal.Instant.from(record.createdAt),
      body,
      replyTo,
      edited: false,
      deleted: false,
      reactions: new Map(),
      playedBy: [],
      delivery: deliveryOf(record),
      requestId: record.requestId,
      local: true,
      unsettled: true,
      queuedOrder: record.order,
      ...(fileFailureOf(record)?.file === undefined
        ? {}
        : { failedFile: fileFailureOf(record)!.file }),
    });
  }
  void pendingKeys;
  return out.sort(compareShown);
}

/** A file of a conversation, and who sent it. */
export interface ChannelFile {
  readonly mediaId: string;
  readonly kind: "image" | "video";
  readonly author: string;
}

/**
 * Every picture and video of one channel in feed order: what the media viewer
 * pages through. Deleted messages have none.
 */
export function mediaOfChannel(
  messages: readonly ShownMessage[],
  channel: string,
): ChannelFile[] {
  const out: ChannelFile[] = [];
  for (const message of messages) {
    if (message.channel !== channel || message.deleted) continue;
    if (message.body.kind !== "media") continue;
    for (const file of message.body.items) {
      out.push({
        mediaId: file.mediaId,
        kind: file.kind,
        author: message.author,
      });
    }
  }
  return out;
}

// -- channels -----------------------------------------------------------------

export interface Participant {
  readonly id: string;
  readonly name: string;
  readonly teamId: string | null;
  /** Which side of the current run the member is on. */
  readonly side: "seeker" | "hider" | undefined;
}

/** A member with no name shows as a question mark, never as nothing. */
export const nameOrUnknown = (name: string | undefined): string =>
  name === undefined || name.trim() === "" ? "?" : name;

export function authorOf(
  id: string,
  people: ReadonlyMap<string, Participant>,
): FeedAuthor {
  const who = people.get(id);
  return {
    id,
    name: userText(nameOrUnknown(who?.name)),
    ...(who?.side === undefined ? {} : { side: who.side }),
  };
}

export interface MediaUrls {
  /**
   * What a picture or a video's still shows, `cssWidth` CSS pixels wide: the
   * sharp file once it is there, a small one to show blurred meanwhile.
   */
  picture(
    mediaId: string,
    cssWidth: number,
  ): { src?: string; placeholder?: string; preview?: true };
  /** How the server's copy is doing, once it has said. */
  health?(mediaId: string): "processing" | "failed" | "ready" | undefined;
  /** The file itself, once it has an address (the sender has it at once). */
  download?(mediaId: string): string | undefined;
}

export interface Playing {
  readonly messageId: string;
  readonly state: "playing" | "paused";
  readonly position: Temporal.Duration;
  readonly rate: 1 | 1.5 | 2;
}

export interface UploadView {
  /** The upload of a queued file, by the file's local id. */
  of(localId: string): UploadInfo | undefined;
}

export interface BuildOptions {
  readonly viewer: string;
  readonly channel: string;
  readonly people: ReadonlyMap<string, Participant>;
  readonly log: ChatLog;
  readonly messages: readonly ShownMessage[];
  readonly urls: MediaUrls;
  readonly uploads: UploadView;
  /** The device has no connection: a file that waits says it goes later. */
  readonly offline?: boolean;
  readonly playing: Playing | undefined;
  /** The viewer has played these. */
  readonly played: ReadonlySet<string>;
  /** The line "new messages" goes before this message. */
  readonly unreadFrom:
    | {
      readonly id: string;
      readonly count: number;
      /** The viewer was offline this long before they came. */
      readonly away?: Temporal.Duration | undefined;
    }
    | undefined;
  /** System lines, cards and the catch-up card of the channel. */
  readonly extras: readonly FeedItem[];
  /** The log position of an extra, for events of one instant. */
  readonly ranks?: ReadonlyMap<string, number> | undefined;
}

function excerptOf(message: ChatMessage | undefined): TextContent {
  if (message === undefined || message.deleted) {
    return ref("feed.message.deleted");
  }
  switch (message.body.kind) {
    case "text":
      return userText(plainText(message.body.blocks as never));
    case "media":
      return message.body.caption === null
        ? ref("game.feed.reply.media")
        : userText(plainText(message.body.caption.blocks as never));
    case "voice":
      return ref("game.feed.reply.voice");
    case "location":
      return ref("game.feed.reply.location");
  }
}

function replyOf(
  id: string | null,
  log: ChatLog,
  people: ReadonlyMap<string, Participant>,
): ReplyPreview | undefined {
  if (id === null) return undefined;
  const target = log.byId.get(id);
  if (target === undefined) return undefined;
  return {
    id,
    author: userText(people.get(target.author)?.name ?? "?"),
    excerpt: excerptOf(target),
  };
}

function reactionsOf(
  message: ShownMessage,
  viewer: string,
): Reaction[] {
  return [...message.reactions].map(([emoji, by]) => ({
    emoji,
    count: by.length,
    own: by.includes(viewer),
  }));
}

function contentOf(
  message: ShownMessage,
  options: BuildOptions,
): MessageItem["content"] {
  if (message.deleted) return { kind: "deleted" };
  const { body } = message;
  switch (body.kind) {
    case "text":
      return { kind: "text", blocks: body.blocks };
    case "media": {
      const name = options.people.get(message.author)?.name ?? "?";
      const items: MediaThumb[] = body.items.map((item) => {
        const facts = options.log.media.get(item.mediaId);
        const local = message.local && message.delivery !== undefined &&
          message.delivery.state !== "delivered";
        const upload = message.failedFile === item.mediaId
          ? { state: "failed" as const }
          : local
          ? options.uploads.of(item.mediaId)
          : undefined;
        const { src, placeholder, preview } = options.urls.picture(
          item.mediaId,
          body.items.length === 1 ? BUBBLE_WIDTH : GRID_WIDTH,
        );
        return {
          id: item.mediaId,
          kind: item.kind,
          ...(src === undefined ? {} : { src }),
          ...(placeholder === undefined ? {} : { placeholder }),
          ...(preview === true ? { preview: true } : {}),
          alt: ref(
            item.kind === "video"
              ? "game.feed.media.altVideo"
              : "game.feed.media.altImage",
            { author: userText(name) },
          ),
          ...(facts?.width == null ? {} : { width: facts.width }),
          ...(facts?.height == null ? {} : { height: facts.height }),
          ...(facts?.duration == null ? {} : { duration: facts.duration }),
          ...(local
            ? { upload: upload ?? waiting(options.offline === true) }
            // The server's copy: while its worker has not made it the preview
            // shows, blurred, with a badge that says so. If the worker gave
            // up, or has not answered for too long, it says that, with a retry.
            : serverUpload({
              health: options.urls.health?.(item.mediaId),
              made: facts !== undefined,
              pictured: src !== undefined || placeholder !== undefined,
              isLocal: isLocalId(item.mediaId),
            })),
        };
      });
      return {
        kind: "media",
        items,
        ...(body.caption === null ? {} : { caption: body.caption.blocks }),
      };
    }
    case "voice": {
      const facts = options.log.media.get(body.mediaId);
      const local = isLocalId(body.mediaId);
      const playing = options.playing?.messageId === message.id
        ? options.playing
        : undefined;
      const names = message.playedBy
        .filter((id) => id !== message.author)
        .map((id) => userText(options.people.get(id)?.name ?? "?"));
      return {
        kind: "voice",
        duration: facts?.duration ?? body.duration,
        waveform: facts?.waveform ?? null,
        // The player asks the server for the address when it is pressed.
        src: body.mediaId,
        // The sender plays their own recording from the device until the
        // server's copy is processed (`urls` serves the local file then).
        ready: (!local && facts !== undefined) ||
          (message.author === options.viewer &&
            options.urls.download?.(body.mediaId) !== undefined),
        ...(playing === undefined ? {} : {
          playback: {
            state: playing.state,
            position: playing.position,
            rate: playing.rate,
          },
        }),
        ...(message.author === options.viewer ? { playedBy: names } : {}),
        played: message.author === options.viewer ||
          options.played.has(message.id),
        ...(local && message.delivery !== undefined &&
            message.delivery.state !== "delivered"
          ? {
            upload: message.failedFile === body.mediaId
              ? { state: "failed" as const }
              : options.uploads.of(body.mediaId) ??
                waiting(options.offline === true),
          }
          : {}),
      };
    }
    case "location":
      return {
        kind: "location",
        ...(body.label === null ? {} : { label: userText(body.label) }),
      };
  }
}

/**
 * What a file the server holds says. The worker's word (`health`) is the
 * truth when it has been heard; the feed's `MediaReady` ends the wait; with
 * neither, a file without any picture yet is processing.
 */
function serverUpload(input: {
  health: "processing" | "failed" | "ready" | undefined;
  made: boolean;
  pictured: boolean;
  isLocal: boolean;
}): { upload?: UploadInfo } {
  if (input.isLocal) return {};
  if (input.health === "failed") return { upload: { state: "failed" } };
  if (input.made || input.health === "ready") return {};
  if (input.health === "processing") {
    return { upload: { state: "processing" } };
  }
  return input.pictured ? {} : { upload: { state: "processing" } };
}

/** A file that is queued and not on its way: `offline` says why. */
const waiting = (offline: boolean): UploadInfo =>
  offline ? { state: "waiting", offline: true } : { state: "waiting" };

/** A queued file has the bridge's id, not a server media id. */
export const isLocalId = (mediaId: string): boolean =>
  !mediaId.startsWith("med_");

/**
 * The items of one channel: its messages, with the system lines, cards and the
 * catch-up card between them in the order of time, and the "new messages" line.
 */
export function feedItemsOf(options: BuildOptions): FeedItem[] {
  const { viewer, channel, people, log } = options;
  const items: {
    at: Temporal.Instant;
    rank: number;
    order: number;
    queuedOrder?: number | undefined;
    item: FeedItem;
  }[] = [];
  let order = 0;
  for (const message of options.messages) {
    if (message.channel !== channel) continue;
    const delivered = message.delivery === undefined ||
      message.delivery.state === "delivered";
    items.push({
      at: message.at,
      rank: message.rank,
      order: order++,
      queuedOrder: message.queuedOrder,
      item: {
        type: "message",
        id: message.id,
        at: message.at,
        author: authorOf(message.author, people),
        own: message.author === viewer,
        content: contentOf(message, options),
        ...(message.edited ? { edited: true } : {}),
        ...(replyOf(message.replyTo, log, people) === undefined
          ? {}
          : { replyTo: replyOf(message.replyTo, log, people)! }),
        ...(message.reactions.size === 0
          ? {}
          : { reactions: reactionsOf(message, viewer) }),
        ...(delivered ? {} : { delivery: message.delivery! }),
      },
    });
  }
  for (const extra of options.extras) {
    if (extra.type === "unread") continue;
    items.push({
      at: extra.at,
      rank: options.ranks?.get(extra.id) ?? Number.MAX_SAFE_INTEGER,
      order: order++,
      item: extra,
    });
  }
  items.sort((a, b) => {
    // Posts not in the log yet go last, after the lines and cards too.
    const byTime = compareShown(a, b);
    if (byTime !== 0) return byTime;
    return a.rank !== b.rank ? a.rank - b.rank : a.order - b.order;
  });
  const list = items.map((entry) => entry.item);
  if (options.unreadFrom !== undefined) {
    const at = list.findIndex((item) => item.id === options.unreadFrom!.id);
    if (at >= 0) {
      list.splice(at, 0, {
        type: "unread",
        id: "unread",
        count: options.unreadFrom.count,
        ...(options.unreadFrom.away === undefined
          ? {}
          : { away: options.unreadFrom.away }),
      });
    }
  }
  return list;
}

// -- channels and unread ------------------------------------------------------

export interface ChannelSpec {
  readonly id: string;
  readonly kind: "everyone" | "seekers" | "team";
  readonly canPost: boolean;
}

/**
 * The channels the viewer can read (03 §6.1): Everyone always, the Seekers of
 * the run for a seeker, and the viewer's team once it has more than one player.
 */
export function channelsOf(
  state: PlayState,
  viewer: string,
  /**
   * The server's word for the viewer's side. A viewer's streams may start at
   * the run, so the folded game cannot always say who hides.
   */
  role: "hider" | "seeker" | "spectator",
): ChannelSpec[] {
  const spectator = role === "spectator";
  const list: ChannelSpec[] = [
    { id: "everyone", kind: "everyone", canPost: !spectator },
  ];
  const me = state.game.config.roster.members.find((m) => m.id === viewer);
  if (spectator || me === undefined || me.teamId === null) return list;
  if (activeRun(state) !== undefined && role === "seeker") {
    list.push({ id: "seekers", kind: "seekers", canPost: true });
  }
  const mates = activePlayers(state.game).filter((m) => m.teamId === me.teamId);
  if (mates.length > 1) {
    list.push({ id: `team:${me.teamId}`, kind: "team", canPost: true });
  }
  return list;
}

export interface Unread {
  /** The earliest message the viewer has not read. */
  readonly first: string;
  readonly count: number;
}

/**
 * Messages of others after the viewer's read marker, by channel. `seen` is
 * what this device has shown the viewer and not yet had the server record (a
 * marker waiting for a connection): the later of the two counts as read.
 */
export function unreadByChannel(
  state: PlayState,
  viewer: string,
  seen?: ReadonlyMap<string, number>,
): ReadonlyMap<string, Unread> {
  const reads = state.feed.reads[viewer] ?? {};
  const found = new Map<string, Unread & { n: number }>();
  for (const message of Object.values(state.feed.messages)) {
    if (message.deleted || message.author === viewer) continue;
    const read = Math.max(
      reads[message.channel] ?? 0,
      seen?.get(message.channel) ?? 0,
    );
    if (read >= message.n) continue;
    const now = found.get(message.channel);
    found.set(
      message.channel,
      now === undefined ? { first: message.id, count: 1, n: message.n } : {
        first: message.n < now.n ? message.id : now.first,
        count: now.count + 1,
        n: Math.min(now.n, message.n),
      },
    );
  }
  return new Map(
    [...found].map((
      [channel, { first, count }],
    ) => [channel, { first, count }]),
  );
}

/** The number on the Feed tab: unread messages in every channel. */
export function unreadTotal(state: PlayState, viewer: string): number {
  let total = 0;
  for (const entry of unreadByChannel(state, viewer).values()) {
    total += entry.count;
  }
  return total;
}

/** The newest message of a channel, for the read marker. */
export function lastMessageOf(
  state: PlayState,
  channel: string,
): { id: string; n: number } | undefined {
  let last: { id: string; n: number } | undefined;
  for (const message of Object.values(state.feed.messages)) {
    if (message.channel !== channel) continue;
    if (last === undefined || message.n > last.n) {
      last = { id: message.id, n: message.n };
    }
  }
  return last;
}

/** Where the viewer has read up to in a channel (`n` of the last message). */
export function readMark(
  state: PlayState,
  viewer: string,
  channel: string,
): number {
  return state.feed.reads[viewer]?.[channel] ?? 0;
}

// -- system lines and catch-up -------------------------------------------------

const SYSTEM_EVENTS: Readonly<Record<string, SystemEventKind>> = {
  RunPlanningStarted: "runStarted",
  HidingPeriodEnded: "hidingEnded",
  EndGameAnnounced: "endGameStarted",
  GamePaused: "paused",
  GameResumed: "resumed",
  HiderFoundConfirmed: "found",
  MemberLeft: "playerLeft",
  GameDayEnded: "gameDayEnded",
  GameDayStarted: "gameDayStarted",
  CorrectionProposed: "correctionProposed",
  CorrectionApplied: "correctionApplied",
  DisputeOpened: "disputeOpened",
};

/** Lines of the Everyone feed for the game events the viewer received. */
export function systemItemsOf(
  items: readonly StreamItem[],
  people: ReadonlyMap<string, Participant>,
): SystemItem[] {
  return systemLinesOf(items, people).map((line) => line.item);
}

/** The same lines with their place in the log. */
export function systemLinesOf(
  items: readonly StreamItem[],
  people: ReadonlyMap<string, Participant>,
): { item: SystemItem; rank: number }[] {
  const out: { item: SystemItem; rank: number }[] = [];
  const seen = new Set<string>();
  for (const [rank, item] of items.entries()) {
    const event = SYSTEM_EVENTS[item.type];
    if (event === undefined) continue;
    // The same public event reaches both side streams.
    const key = `${item.type}:${item.at}:${item.runId ?? ""}:${
      JSON.stringify(item.data)
    }`;
    if (seen.has(key)) continue;
    seen.add(key);
    const data = object(item.data);
    const who = str(item.actor) ?? str(data?.["membershipId"]) ??
      str(data?.["proposedBy"]) ?? str(data?.["openedBy"]);
    const name = who === undefined ? undefined : people.get(who)?.name;
    out.push({
      rank,
      item: {
        type: "system",
        id: `system-${item.type}-${item.at}-${item.runId ?? item.seq}`,
        at: Temporal.Instant.from(item.at),
        event,
        ...(name === undefined ? {} : { params: { name: userText(name) } }),
        // Who paused or resumed is part of the line: without a name it is
        // "someone".
        ...(event === "paused" || event === "resumed" ||
            event === "playerLeft" || event === "correctionProposed" ||
            event === "disputeOpened"
          ? {
            params: {
              name: name === undefined
                ? ref("feed.system.someone")
                : userText(name),
            },
          }
          : {}),
      },
    });
  }
  return out;
}

/** The time the viewer lost the connection and found it again. */
export interface OfflineWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** How long the viewer has to be away for the feed to say what happened. */
export const CATCH_UP_AFTER = Temporal.Duration.from({ minutes: 2 });

/**
 * "While you were offline": what reached this device with a time inside the
 * window. Messages count when somebody else wrote them.
 */
export function catchUpOf(
  window: OfflineWindow,
  items: readonly StreamItem[],
  viewer: string,
  feed: readonly FeedItem[],
  /** The "new messages" line already says how many came: leave them out. */
  withoutMessages = false,
): SystemItem {
  const inside = (at: string) => {
    const instant = Temporal.Instant.from(at);
    return Temporal.Instant.compare(instant, window.from) > 0 &&
      Temporal.Instant.compare(instant, window.to) <= 0;
  };
  const counts = { questions: 0, curses: 0, messages: 0, other: 0 };
  const first: Partial<Record<CatchUpCount["kind"], string>> = {};
  const seen = new Set<string>();
  for (const item of items) {
    if (!inside(item.at)) continue;
    const data = object(item.data);
    let kind: CatchUpCount["kind"] | undefined;
    let target: string | undefined;
    if (item.type === "MessagePosted") {
      if (withoutMessages || str(data?.["author"]) === viewer) continue;
      kind = "messages";
      target = str(data?.["messageId"]);
    } else if (item.type === "QuestionAnswered") {
      kind = "questions";
      target = `question-${str(data?.["questionId"]) ?? item.seq}`;
    } else if (item.type === "CurseCast") {
      kind = "curses";
      target = `curse-${str(data?.["curseId"]) ?? item.seq}`;
    } else if (SYSTEM_EVENTS[item.type] !== undefined) {
      kind = "other";
    }
    if (kind === undefined) continue;
    const key = `${item.type}:${item.at}:${item.logSeq ?? item.seq}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts[kind]++;
    if (first[kind] === undefined && target !== undefined) first[kind] = target;
  }
  // A jump goes to an item that exists in this feed.
  const ids = new Set(feed.map((entry) => entry.id));
  const list: CatchUpCount[] = (
    ["questions", "curses", "messages", "other"] as const
  ).map((kind) => ({
    kind,
    count: counts[kind],
    ...(first[kind] !== undefined && ids.has(first[kind]!)
      ? { targetId: first[kind]! }
      : {}),
  }));
  return {
    type: "system",
    id: `catchup-${window.from.toString()}`,
    at: window.from,
    event: "runStarted",
    variant: "catchUp",
    away: window.from.until(window.to, { largestUnit: "hour" }),
    counts: list,
  };
}

// -- the outbox ---------------------------------------------------------------

/** What an outbox record is, in a few words, for the list of waiting changes. */
export function pendingOf(
  record: OutboxRecord,
  channelName: (channel: string) => TextContent,
  now: Temporal.Instant,
): PendingIntent {
  const payload = obj(record.payload);
  const kindOf = (): PendingIntent["kind"] => {
    switch (record.type) {
      case "PostMessage": {
        const kind = obj(payload["body"])["kind"];
        return kind === "voice" ? "voice" : kind === "media" ? "media" : "chat";
      }
      case "EditMessage":
      case "DeleteMessage":
        return "chat";
      case "AddReaction":
      case "RemoveReaction":
        return "reaction";
      case "SendAnswer":
        return "answer";
      case "AskQuestion":
      case "StartThermometer":
      case "CancelThermometer":
        return "question";
      case "CastCurse":
        return "curse";
      default:
        return "other";
    }
  };
  const channel = str(payload["channel"]);
  const summary: TextContent = (() => {
    switch (record.type) {
      case "PostMessage":
        return ref("game.outbox.item.post", {
          channel: channel === undefined
            ? ref("game.feed.channel.everyone")
            : channelName(channel),
        });
      case "EditMessage":
        return ref("game.outbox.item.edit");
      case "DeleteMessage":
        return ref("game.outbox.item.delete");
      case "AddReaction":
      case "RemoveReaction":
        return ref("game.outbox.item.reaction", {
          emoji: str(payload["emoji"]) ?? "",
        });
      case "StartHidingPeriod":
        return ref("game.outbox.item.startHiding");
      case "DeclareStation":
        return ref("game.outbox.item.station");
      case "AskQuestion":
      case "StartThermometer":
      case "CancelThermometer":
        return ref("game.outbox.item.question");
      case "SendAnswer":
        return ref("game.outbox.item.answer");
      default:
        return ref("game.outbox.item.other");
    }
  })();
  const delivery = deliveryOf(record);
  void now;
  const preview = ((): TextContent | undefined => {
    if (record.type === "EditMessage") {
      const text = str(payload["text"]);
      return text === undefined ? undefined : userText(text);
    }
    if (record.type !== "PostMessage") return undefined;
    const body = obj(payload["body"]);
    switch (body["kind"]) {
      case "text":
        return typeof body["text"] === "string"
          ? userText(plainText(richTextOf(body["text"]).blocks as never))
          : undefined;
      case "media":
        return typeof body["caption"] === "string" && body["caption"] !== ""
          ? userText(plainText(richTextOf(body["caption"]).blocks as never))
          : ref("game.feed.reply.media");
      case "voice":
        return ref("game.feed.reply.voice");
      case "location":
        return ref("game.feed.reply.location");
      default:
        return undefined;
    }
  })();
  return {
    id: record.requestId,
    kind: kindOf(),
    summary,
    ...(preview === undefined ? {} : { preview }),
    queuedAt: Temporal.Instant.from(record.createdAt),
    ...(record.deadline === undefined
      ? {}
      : { deadline: Temporal.Instant.from(record.deadline) }),
    attempts: record.attempts,
    state: delivery.state === "failed"
      ? "failed"
      : delivery.state === "sending"
      ? "sending"
      : "queued",
    ...(delivery.problem === undefined ? {} : { problem: delivery.problem }),
    discardable: (record.status === "rejected" ||
      (record.status === "queued" && record.cancelable)) &&
      (record.type === "PostMessage" || record.type === "EditMessage" ||
        record.type === "DeleteMessage" || record.type === "AddReaction" ||
        record.type === "RemoveReaction"),
  };
}

/** A gap as the "new messages" line says it: whole minutes, at least one. */
export function awayFor(from: Temporal.Instant, to: Temporal.Instant) {
  const rounded = from.until(to, {
    largestUnit: "hour",
    smallestUnit: "minute",
    roundingMode: "halfExpand",
  });
  return rounded.sign <= 0 ? Temporal.Duration.from({ minutes: 1 }) : rounded;
}

/** The name of an author as a string, for a reply or a notice. */
export function nameOf(
  id: string,
  people: ReadonlyMap<string, Participant>,
): UserText {
  return userText(people.get(id)?.name ?? "?");
}
