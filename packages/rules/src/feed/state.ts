// Feed and chat: state, events and intents (01 §1.8, 03 §6).
//
// Chat lives in the game event log: one ordering, one visibility mechanism and
// one resume protocol. The log is append-only. An edit or a delete is an event
// that follows the message, so the original text stays in the log for audit
// and clients show the latest version.
//
// Who sees a message follows its channel:
// - `everyone`: public. Spectators read it too.
// - `seekers`: the seeker side of the run it was sent in.
// - `team:<teamId>`: the members of that team.
// The last two are not stored in a side's class stream. The event names its
// `recipients`, and only their own streams carry it. A team that hides in a
// later run therefore never reads the seekers' chat of an earlier run, and the
// hider team's chat is never in a seeker stream.
//
// Markers (read, played) are events too, so they follow the member across
// devices. They go to the member's own stream only, plus the sender of a
// voice message when both sit on the same side.
import type { DomainEvent, Id, Intent } from "../harness.ts";
import type { MembershipId, TeamId } from "../game/state.ts";
import { defineVisibility } from "../visibility.ts";
import type { Block } from "./markdown.ts";

export type MessageId = Id<"Message">;

/** `everyone`, `seekers` or `team:<teamId>`. */
export type FeedChannel = "everyone" | "seekers" | `team:${string}`;

export const EVERYONE: FeedChannel = "everyone";
export const SEEKERS: FeedChannel = "seekers";
export const teamChannel = (teamId: TeamId): FeedChannel => `team:${teamId}`;

export type ChannelRef =
  | { kind: "everyone" }
  | { kind: "seekers" }
  | { kind: "team"; teamId: TeamId };

/** `null` for anything that is not a channel id. */
export function parseChannel(id: string): ChannelRef | null {
  if (id === "everyone") return { kind: "everyone" };
  if (id === "seekers") return { kind: "seekers" };
  if (id.startsWith("team:") && id.length > 5 && id.length <= 80) {
    return { kind: "team", teamId: id.slice(5) as TeamId };
  }
  return null;
}

/** Edits are possible this long after the message (03 §6.2). */
export const EDIT_WINDOW = Temporal.Duration.from({ minutes: 5 });
/** Up to ten images or videos in one message (03 §6.2). */
export const MAX_MEDIA_PER_MESSAGE = 10;
/** A voice message is at most five minutes (03 §6.2). */
export const MAX_VOICE_DURATION = Temporal.Duration.from({ minutes: 5 });
export const MAX_LABEL_LENGTH = 200;
export const MAX_MENTIONS = 10;
export const MAX_REACTIONS_PER_MESSAGE = 24;
/** One member can react to one message with up to three different emoji. */
export const MAX_REACTIONS_PER_MEMBER = 3;

// ---------------------------------------------------------------------------
// Message bodies

export interface MediaRef {
  mediaId: string;
  kind: "image" | "video";
}

/** A validated text: the canonical markdown and the tree clients render. */
export interface RichText {
  text: string;
  blocks: readonly Block[];
}

export interface FeedPoint {
  lat: number;
  lon: number;
}

export type MessageBody =
  | ({ kind: "text"; mentions: readonly MembershipId[] } & RichText)
  | { kind: "media"; items: readonly MediaRef[]; caption: RichText | null }
  | { kind: "voice"; mediaId: string; duration: Temporal.Duration }
  | { kind: "location"; point: FeedPoint; label: string | null };

export type BodyKind = MessageBody["kind"];

/** What an edit may replace: the text, or the caption of a media message. */
export type EditedBody =
  | ({ kind: "text" } & RichText)
  | { kind: "media"; caption: RichText | null };

/** The curse that soft-blocked a message the sender chose to send anyway. */
export interface SoftBlockOverride {
  curseId: Id<"CurseInstance">;
  ruleId: string;
}

// ---------------------------------------------------------------------------
// State

export interface FeedMessage {
  id: MessageId;
  channel: FeedChannel;
  author: MembershipId;
  at: Temporal.Instant;
  /** Position in the feed, from 1. Read markers compare these. */
  n: number;
  kind: BodyKind;
  /** `null` for a public message. */
  recipients: readonly MembershipId[] | null;
  deleted: boolean;
  /** Emoji to the members who reacted. */
  reactions: Readonly<Record<string, readonly MembershipId[]>>;
  /** Members who played a voice message. */
  played: readonly MembershipId[];
  /** Media ids in the message, for `MediaReady`. */
  mediaIds: readonly string[];
}

export interface FeedState {
  /** The `n` of the last message. */
  count: number;
  messages: Readonly<Record<string, FeedMessage>>;
  /** Per member and channel, the `n` of the last message read. */
  reads: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Media id to the message that holds it. */
  media: Readonly<Record<string, MessageId>>;
  /** Media ids the processor reported ready. */
  ready: readonly string[];
}

export function emptyFeed(): FeedState {
  return { count: 0, messages: {}, reads: {}, media: {}, ready: [] };
}

// ---------------------------------------------------------------------------
// Events

type FEv<T extends string, P> = DomainEvent<T, P>;

/** Present on every event that follows a message: who may see it. */
interface Audience {
  channel: FeedChannel;
  /** `null`: public. */
  recipients: readonly MembershipId[] | null;
}

export type FeedEvent =
  | FEv<
    "MessagePosted",
    Audience & {
      messageId: MessageId;
      author: MembershipId;
      body: MessageBody;
      replyTo: MessageId | null;
      softBlockOverridden: SoftBlockOverride | null;
    }
  >
  | FEv<
    "MessageEdited",
    Audience & {
      messageId: MessageId;
      author: MembershipId;
      body: EditedBody;
    }
  >
  | FEv<
    "MessageDeleted",
    Audience & {
      messageId: MessageId;
      author: MembershipId;
    }
  >
  | FEv<
    "ReactionAdded",
    Audience & {
      messageId: MessageId;
      emoji: string;
      by: MembershipId;
    }
  >
  | FEv<
    "ReactionRemoved",
    Audience & {
      messageId: MessageId;
      emoji: string;
      by: MembershipId;
    }
  >
  /** The member's own stream only. */
  | FEv<"ChannelRead", {
    membershipId: MembershipId;
    channel: FeedChannel;
    upTo: MessageId;
  }>
  /** The listener, and the sender when both are on the same side. */
  | FEv<"VoicePlayed", {
    messageId: MessageId;
    by: MembershipId;
    author: MembershipId;
    notify: readonly MembershipId[];
  }>
  /** The media worker finished a file of the message (`media.ready`). */
  | FEv<
    "MediaReady",
    Audience & {
      messageId: MessageId;
      mediaId: string;
      width: number | null;
      height: number | null;
      duration: Temporal.Duration | null;
      /** About 100 peaks, 0 to 255. Voice messages only. */
      waveform: readonly number[] | null;
    }
  >;

export type FeedEventType = FeedEvent["type"];

/**
 * Who the full payload goes to. A public message is a public event. Anything
 * else goes to the named members' own streams and nowhere else, and nobody
 * gets even a redacted form.
 */
const audience = {
  visibility: "actor_only",
  visibilityWhen: (p: Audience) =>
    p.recipients === null ? "public" : "actor_only",
  recipients: (p: Audience) => p.recipients ?? [],
  reveals: [],
} as const;

export const feedVisibility = defineVisibility<FeedEvent>({
  MessagePosted: audience,
  MessageEdited: audience,
  MessageDeleted: audience,
  ReactionAdded: audience,
  ReactionRemoved: audience,
  ChannelRead: {
    visibility: "actor_only",
    recipients: (p) => [p.membershipId],
    reveals: [],
  },
  VoicePlayed: {
    visibility: "actor_only",
    recipients: (p) => p.notify,
    reveals: [],
  },
  MediaReady: audience,
});

// ---------------------------------------------------------------------------
// Intents. The actor is the intent's membership (`ctx.actor`).

export type NewBody =
  | { kind: "text"; text: string }
  | {
    kind: "media";
    items: readonly MediaRef[];
    /** Markdown. */
    caption: string | null;
  }
  | { kind: "voice"; mediaId: string; duration: Temporal.Duration }
  | { kind: "location"; point: FeedPoint; label: string | null };

export type FeedIntent =
  | Intent<"PostMessage", {
    channel: FeedChannel;
    body: NewBody;
    replyTo?: MessageId;
    mentions?: readonly MembershipId[];
    /** "Send anyway" after a soft block (04 `Composer.softBlock`). */
    overrideSoftBlock?: boolean;
  }>
  /** A text message: the new text. A media message: the new caption, `""` removes it. */
  | Intent<"EditMessage", { messageId: MessageId; text: string }>
  | Intent<"DeleteMessage", { messageId: MessageId }>
  | Intent<"AddReaction", { messageId: MessageId; emoji: string }>
  | Intent<"RemoveReaction", { messageId: MessageId; emoji: string }>
  | Intent<"MarkChannelRead", { channel: FeedChannel; upTo: MessageId }>
  | Intent<"MarkVoicePlayed", { messageId: MessageId }>
  // System only: the media worker's `media.ready`.
  | Intent<"ReportMediaReady", {
    mediaId: string;
    width: number | null;
    height: number | null;
    duration: Temporal.Duration | null;
    waveform: readonly number[] | null;
  }>;

export const FEED_INTENT_TYPES: ReadonlySet<string> = new Set<
  FeedIntent["type"]
>([
  "PostMessage",
  "EditMessage",
  "DeleteMessage",
  "AddReaction",
  "RemoveReaction",
  "MarkChannelRead",
  "MarkVoicePlayed",
  "ReportMediaReady",
]);

export const FEED_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.keys(feedVisibility),
);

// ---------------------------------------------------------------------------
// Evolve

const withMessage = (
  feed: FeedState,
  id: string,
  f: (m: FeedMessage) => FeedMessage,
): FeedState => {
  const m = feed.messages[id];
  return m === undefined
    ? feed
    : { ...feed, messages: { ...feed.messages, [id]: f(m) } };
};

/** Folds one feed event into the state. */
export function evolveFeedState(
  feed: FeedState,
  event: FeedEvent,
): FeedState {
  switch (event.type) {
    case "MessagePosted": {
      const p = event.payload;
      const n = feed.count + 1;
      const mediaIds = p.body.kind === "media"
        ? p.body.items.map((i) => i.mediaId)
        : p.body.kind === "voice"
        ? [p.body.mediaId]
        : [];
      const media = { ...feed.media };
      for (const id of mediaIds) media[id] = p.messageId;
      return {
        ...feed,
        count: n,
        media,
        messages: {
          ...feed.messages,
          [p.messageId]: {
            id: p.messageId,
            channel: p.channel,
            author: p.author,
            at: event.at,
            n,
            kind: p.body.kind,
            recipients: p.recipients,
            deleted: false,
            reactions: {},
            played: [],
            mediaIds,
          },
        },
      };
    }
    case "MessageEdited":
      // The body is not kept: the log holds every version.
      return feed;
    case "MessageDeleted":
      return withMessage(feed, event.payload.messageId, (m) => ({
        ...m,
        deleted: true,
      }));
    case "ReactionAdded":
      return withMessage(feed, event.payload.messageId, (m) => {
        const now = m.reactions[event.payload.emoji] ?? [];
        if (now.includes(event.payload.by)) return m;
        return {
          ...m,
          reactions: {
            ...m.reactions,
            [event.payload.emoji]: [...now, event.payload.by],
          },
        };
      });
    case "ReactionRemoved":
      return withMessage(feed, event.payload.messageId, (m) => {
        const left = (m.reactions[event.payload.emoji] ?? []).filter((id) =>
          id !== event.payload.by
        );
        const reactions = { ...m.reactions };
        if (left.length === 0) delete reactions[event.payload.emoji];
        else reactions[event.payload.emoji] = left;
        return { ...m, reactions };
      });
    case "ChannelRead": {
      const message = feed.messages[event.payload.upTo];
      if (message === undefined) return feed;
      const mine = feed.reads[event.payload.membershipId] ?? {};
      if ((mine[event.payload.channel] ?? 0) >= message.n) return feed;
      return {
        ...feed,
        reads: {
          ...feed.reads,
          [event.payload.membershipId]: {
            ...mine,
            [event.payload.channel]: message.n,
          },
        },
      };
    }
    case "VoicePlayed":
      return withMessage(
        feed,
        event.payload.messageId,
        (m) =>
          m.played.includes(event.payload.by)
            ? m
            : { ...m, played: [...m.played, event.payload.by] },
      );
    case "MediaReady":
      return feed.ready.includes(event.payload.mediaId)
        ? feed
        : { ...feed, ready: [...feed.ready, event.payload.mediaId] };
  }
}
