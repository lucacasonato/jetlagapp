// Feed and chat routes (03 §6, 05 §4.2). Chat lives in the game event log, so
// the realtime streams carry every change as it happens. These routes are how
// a member writes, how a device that was away loads the history, and where the
// composer learns about a soft block.
//
// Message ids are `msg_<Idempotency-Key>`. The client knows its id before the
// request is answered, so an optimistic message can be matched to the event
// that confirms it.
import { zDuration, zInstant } from "@jetlag/time";
import { z } from "zod";
import { problemErrors, route } from "./contract.ts";
import { zMediaId } from "./media.ts";

export const MAX_MEDIA_PER_MESSAGE = 10;
export const MAX_MENTIONS = 10;

/** `everyone`, `seekers` or `team:<teamId>` (03 §6.1). */
export const zChannelId = z.string().regex(
  /^(everyone|seekers|team:[A-Za-z0-9_.-]{1,72})$/,
);
export const zMessageId = z.string().regex(/^msg_[0-9a-f-]{36}$/);
export const zMembershipRef = z.string().min(1).max(128);

// -- what a message holds ---------------------------------------------------

export type WireInline =
  | { t: "text"; v: string }
  | { t: "strong" | "em" | "strike"; c: WireInline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: WireInline[] }
  | { t: "br" };

/** The validated markdown tree (03 §6.2): clients render this, not raw text. */
export const zInline: z.ZodType<WireInline> = z.lazy(() =>
  z.union([
    z.object({ t: z.literal("text"), v: z.string() }),
    z.object({
      t: z.enum(["strong", "em", "strike"]),
      c: z.array(zInline),
    }),
    z.object({ t: z.literal("code"), v: z.string() }),
    z.object({
      t: z.literal("link"),
      href: z.string(),
      c: z.array(zInline),
    }),
    z.object({ t: z.literal("br") }),
  ])
);

export const zBlock = z.union([
  z.object({ t: z.literal("p"), c: z.array(zInline) }),
  z.object({
    t: z.enum(["ul", "ol"]),
    items: z.array(z.array(zInline)),
  }),
]);

export const zRichText = z.object({
  /** Canonical markdown: what an editor shows. */
  text: z.string(),
  blocks: z.array(zBlock),
});

const zPoint = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
});

/** A file of a message. The size fields are `null` until the worker is done. */
export const zMessageMedia = z.object({
  mediaId: zMediaId,
  kind: z.enum(["image", "video"]),
  ready: z.boolean(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  duration: zDuration.nullable(),
});

export const zMessageBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    ...zRichText.shape,
    mentions: z.array(zMembershipRef),
  }),
  z.object({
    kind: z.literal("media"),
    items: z.array(zMessageMedia),
    caption: zRichText.nullable(),
  }),
  z.object({
    kind: z.literal("voice"),
    mediaId: zMediaId,
    duration: zDuration,
    ready: z.boolean(),
    /** About 100 peaks, 0 to 255, once the file is processed. */
    waveform: z.array(z.number().int().min(0).max(255)).nullable(),
  }),
  z.object({
    kind: z.literal("location"),
    point: zPoint,
    label: z.string().nullable(),
  }),
]);
export type MessageBodyView = z.infer<typeof zMessageBody>;

export const zMessage = z.object({
  id: zMessageId,
  channel: zChannelId,
  author: zMembershipRef,
  at: zInstant,
  runId: z.string().nullable(),
  replyTo: zMessageId.nullable(),
  /** `null` once the message is deleted: the text is not shown again. */
  body: zMessageBody.nullable(),
  editedAt: zInstant.nullable(),
  deletedAt: zInstant.nullable(),
  reactions: z.array(z.object({
    emoji: z.string(),
    by: z.array(zMembershipRef),
  })),
  /** Who played a voice message. Only the sender sees the list. */
  playedBy: z.array(zMembershipRef).nullable(),
  /** The author wrote it despite a soft block (the Zipped Lip). */
  softBlockOverridden: z.boolean(),
});
export type MessageView = z.infer<typeof zMessage>;

// -- channels ---------------------------------------------------------------

export const zSoftBlock = z.object({
  /** The rule behind it, such as `zipped_lip_no_speech`. */
  rule: z.string(),
  /** Game-clock end, or `null` while the game clock is stopped. */
  until: zInstant.nullable(),
});

export const zChannel = z.object({
  id: zChannelId,
  kind: z.enum(["everyone", "seekers", "team"]),
  teamId: z.string().nullable(),
  /** The run a Seekers channel belongs to. */
  runId: z.string().nullable(),
  /** Spectators read, they do not write. */
  canPost: z.boolean(),
  /** Messages from others after the read marker. */
  unread: z.number().int().min(0),
  lastMessageId: zMessageId.nullable(),
  /** What the composer must warn about for this member now. */
  softBlock: zSoftBlock.nullable(),
});

export const zChannels = z.object({ channels: z.array(zChannel) });

// -- writing ----------------------------------------------------------------

/** What the server answers for every write. */
export const zFeedReceipt = z.object({
  messageId: zMessageId,
  /** Server receipt time. */
  receivedAt: zInstant,
});

const zPostBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    /** Markdown subset. The server checks it; see `MessageView.body`. */
    text: z.string().min(1).max(20_000),
  }),
  z.object({
    kind: z.literal("media"),
    /** Committed with `POST /v1/media`, purpose `chat`. Upload may still run. */
    mediaIds: z.array(zMediaId).min(1).max(MAX_MEDIA_PER_MESSAGE),
    caption: z.string().max(20_000).optional(),
  }),
  z.object({
    kind: z.literal("voice"),
    mediaId: zMediaId,
    duration: zDuration,
  }),
  z.object({
    kind: z.literal("location"),
    point: zPoint,
    label: z.string().max(1000).optional(),
  }),
]);

const gameMember = { kind: "game", param: "gameId", as: "member" } as const;
const tags = ["feed"] as const;
const gameId = z.string().min(1);

export const feedRoutes = {
  channels: route({
    method: "GET",
    path: "/v1/games/{gameId}/feed/channels",
    summary: "The channels this member can read, with unread counts",
    tags,
    policy: gameMember,
    input: z.object({ gameId }),
    output: zChannels,
    errors: problemErrors("auth.forbidden", "server.unavailable"),
  }),
  history: route({
    method: "GET",
    path: "/v1/games/{gameId}/feed",
    summary: "Messages of one channel, newest first",
    tags,
    policy: gameMember,
    input: z.object({
      gameId,
      channel: zChannelId,
      /** The `nextCursor` of the previous page. */
      before: z.string().min(1).max(64).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    output: z.object({
      items: z.array(zMessage),
      nextCursor: z.string().nullable(),
    }),
    errors: problemErrors(
      "auth.forbidden",
      "feed.channel_unknown",
      "server.unavailable",
    ),
  }),
  post: route({
    method: "POST",
    path: "/v1/games/{gameId}/feed/messages",
    summary: "Send a message",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({
      gameId,
      channel: zChannelId,
      body: zPostBody,
      replyTo: zMessageId.optional(),
      mentions: z.array(zMembershipRef).max(MAX_MENTIONS).optional(),
      /** "Send anyway" after `feed.soft_block`. */
      overrideSoftBlock: z.boolean().optional(),
    }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.not_a_member",
      "feed.read_only",
      "feed.unavailable",
      "feed.channel_unknown",
      "feed.channel_forbidden",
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
      "feed.voice_duration",
      "feed.location_invalid",
      "feed.location_label_invalid",
      "server.unavailable",
    ),
  }),
  edit: route({
    method: "PATCH",
    path: "/v1/games/{gameId}/feed/messages/{messageId}",
    summary:
      "Edit a text message, or the caption of a media message, within five minutes",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({
      gameId,
      messageId: zMessageId,
      /** For a media message, `""` removes the caption. */
      text: z.string().max(20_000),
    }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.message_unknown",
      "feed.not_author",
      "feed.message_deleted",
      "feed.not_editable",
      "feed.edit_window_over",
      "feed.text_empty",
      "feed.text_too_long",
      "feed.text_invalid",
      "feed.text_html",
      "feed.text_too_complex",
      "feed.link_unsafe",
      "server.unavailable",
    ),
  }),
  delete: route({
    method: "DELETE",
    path: "/v1/games/{gameId}/feed/messages/{messageId}",
    summary: "Delete a message. The log keeps it, viewers see it as deleted.",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({ gameId, messageId: zMessageId }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.message_unknown",
      "feed.not_author",
      "server.unavailable",
    ),
  }),
  react: route({
    method: "PUT",
    path: "/v1/games/{gameId}/feed/messages/{messageId}/reaction",
    summary: "Set whether this member reacts to a message with an emoji",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({
      gameId,
      messageId: zMessageId,
      emoji: z.string().min(1).max(32),
      active: z.boolean(),
    }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.read_only",
      "feed.message_unknown",
      "feed.message_deleted",
      "feed.emoji_invalid",
      "feed.reaction_limit",
      "server.unavailable",
    ),
  }),
  read: route({
    method: "POST",
    path: "/v1/games/{gameId}/feed/read",
    summary: "Mark a channel as read up to a message",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({ gameId, channel: zChannelId, upTo: zMessageId }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.message_unknown",
      "server.unavailable",
    ),
  }),
  played: route({
    method: "POST",
    path: "/v1/games/{gameId}/feed/messages/{messageId}/played",
    summary: "Mark a voice message as played by this member",
    tags,
    policy: gameMember,
    ownIdempotency: true,
    input: z.object({ gameId, messageId: zMessageId }),
    output: zFeedReceipt,
    errors: problemErrors(
      "auth.forbidden",
      "feed.message_unknown",
      "feed.not_voice",
      "server.unavailable",
    ),
  }),
};
