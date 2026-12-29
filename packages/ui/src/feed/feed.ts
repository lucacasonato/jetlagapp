import type { Msg, MsgRef, TextContent, UserText } from "../msg.ts";
import type {
  DiscardReason,
  MicPermission,
  RecordedVoice,
  RecorderSource,
} from "./recorder.ts";
import type { VoiceHaptic } from "./voice-haptics.ts";

// The shapes the feed components take (04 §5.6, 03 §6). They follow the
// feed API of SRV-11 (`packages/api/src/feed.ts`) and the outbox of CLI-02b,
// but this package imports neither: the screens (SCR-09) map one to the other.
// Components are views, so every field here is already resolved for the
// viewer (V2-17).

/** Who wrote something. The side tints the avatar ring. */
export interface FeedAuthor {
  readonly id: string;
  readonly name: UserText;
  readonly src?: string | undefined;
  readonly side?: "seeker" | "hider" | undefined;
}

// -- text -------------------------------------------------------------------

/**
 * The validated markdown tree of a message (03 §6.2). The server parses the
 * text and keeps this tree; the client renders it and never feeds raw text
 * to a markdown renderer or to `{@html}`.
 */
export type RichInline =
  | { readonly t: "text"; readonly v: string }
  | {
    readonly t: "strong" | "em" | "strike";
    readonly c: readonly RichInline[];
  }
  | { readonly t: "code"; readonly v: string }
  | {
    readonly t: "link";
    readonly href: string;
    readonly c: readonly RichInline[];
  }
  | { readonly t: "br" };

export type RichBlock =
  | { readonly t: "p"; readonly c: readonly RichInline[] }
  | {
    readonly t: "ul" | "ol";
    readonly items: readonly (readonly RichInline[])[];
  };

// -- delivery ---------------------------------------------------------------

export const DELIVERY_STATES = [
  "queued",
  "sending",
  "delivered",
  "failed",
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];

/**
 * What the outbox knows about one thing the viewer sent (05 §4.6, 04 §5.9.12).
 * `courier` records map to `sending`, `rejected` to `failed`.
 */
export interface DeliveryInfo {
  readonly state: DeliveryState;
  readonly queuedAt?: Temporal.Instant | undefined;
  /** A running deadline makes a queued item urgent. */
  readonly deadline?: Temporal.Instant | undefined;
  /** Server receipt time, for `delivered`. */
  readonly deliveredAt?: Temporal.Instant | undefined;
  readonly attempts?: number | undefined;
  readonly nextRetryAt?: Temporal.Instant | undefined;
  /** `failed`: the server's error, as a catalog reference with its params. */
  readonly problem?: MsgRef | undefined;
}

// -- uploads ----------------------------------------------------------------

export const UPLOAD_STATES = [
  "waiting",
  "uploading",
  "paused",
  "failed",
  "processing",
  "ready",
] as const;
export type UploadState = (typeof UPLOAD_STATES)[number];

/** Progress of a resumable upload (05 §3.4, 03 §9.6). */
export interface UploadInfo {
  readonly state: UploadState;
  /** Bytes sent so far and in all, for `uploading` and `paused`. */
  readonly sentBytes?: number | undefined;
  readonly totalBytes?: number | undefined;
  /**
   * `waiting`: the device has no connection, so the file goes out when it is
   * back. Without it the file only waits its turn.
   */
  readonly offline?: boolean | undefined;
}

/** Something attached to a message that is not sent yet. */
export interface AttachmentItem {
  readonly id: string;
  readonly kind: "image" | "video" | "location";
  readonly src?: string | undefined;
  /** What it is, for the remove button and the picture's text. */
  readonly name: TextContent;
  readonly upload?: UploadInfo | undefined;
  /** A picture the viewer may hide details in before sending. */
  readonly redactable?: boolean | undefined;
  /** Details in it are hidden already. */
  readonly redacted?: boolean | undefined;
}

// -- messages ---------------------------------------------------------------

export interface Reaction {
  readonly emoji: string;
  readonly count: number;
  /** The viewer reacted with it. */
  readonly own: boolean;
}

/** The message a reply points at, as a short preview. */
export interface ReplyPreview {
  readonly id: string;
  readonly author: UserText;
  /** User text for a text message, a message for "Voice message" and the like. */
  readonly excerpt: TextContent;
}

export interface MediaThumb {
  readonly id: string;
  readonly kind: "image" | "video";
  /** The picture, sharp at the screen's pixel density. Missing until it is there. */
  readonly src?: string | undefined;
  /**
   * A small picture, drawn blurred behind `src` until it has loaded, which
   * then fades in over it. Without `src` it is all there is.
   */
  readonly placeholder?: string | undefined;
  /**
   * `src` (or the placeholder) is only the server's small preview: nothing
   * sharper has been made yet. It is drawn blurred, never as the picture.
   */
  readonly preview?: boolean | undefined;
  readonly alt: TextContent;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  /** For a video. */
  readonly duration?: Temporal.Duration | undefined;
  readonly upload?: UploadInfo | undefined;
}

/** The recorder's state, owned by the caller (04 §5.6 `VoiceMessage`). */
export interface VoicePlayback {
  readonly state: "idle" | "playing" | "paused";
  readonly position: Temporal.Duration;
  readonly rate: 1 | 1.5 | 2;
}

// -- feed items -------------------------------------------------------------

export const SYSTEM_EVENT_KINDS = [
  "runStarted",
  "hidingEnded",
  "endGameStarted",
  "paused",
  "resumed",
  "found",
  "cardCount",
  "playerJoined",
  "playerLeft",
  "gameDayEnded",
  "gameDayStarted",
  "correctionProposed",
  "correctionApplied",
  "disputeOpened",
] as const;
export type SystemEventKind = (typeof SYSTEM_EVENT_KINDS)[number];

export interface CatchUpCount {
  readonly kind: "questions" | "curses" | "messages" | "other";
  readonly count: number;
  /** Where "Jump to" goes: the first item of this kind in the feed. */
  readonly targetId?: string | undefined;
}

export const RICH_CARD_KINDS = [
  "question",
  "curse",
  "powerup",
  "timeTrap",
  "penalty",
  "roll",
  "score",
] as const;
export type RichCardKind = (typeof RICH_CARD_KINDS)[number];

/** What the feed list needs to order, key and position an item. */
interface ItemBase {
  /** Stable. The list keys and measures by it. */
  readonly id: string;
  readonly at: Temporal.Instant;
}

export interface MessageItem extends ItemBase {
  readonly type: "message";
  readonly author: FeedAuthor;
  readonly own: boolean;
  readonly content:
    | { readonly kind: "text"; readonly blocks: readonly RichBlock[] }
    | {
      readonly kind: "media";
      readonly items: readonly MediaThumb[];
      readonly caption?: readonly RichBlock[] | undefined;
    }
    | {
      readonly kind: "voice";
      readonly duration: Temporal.Duration;
      readonly waveform: readonly number[] | null;
      readonly src?: string | undefined;
      readonly ready: boolean;
      readonly playback?: VoicePlayback | undefined;
      /** Who played it. Only the sender gets the list. */
      readonly playedBy?: readonly UserText[] | undefined;
      /** The viewer has played it. */
      readonly played?: boolean | undefined;
      readonly upload?: UploadInfo | undefined;
    }
    | {
      readonly kind: "location";
      readonly label?: UserText | undefined;
      readonly accuracy?: number | undefined;
      readonly staticMap?: string | undefined;
    }
    | { readonly kind: "deleted" };
  readonly edited?: boolean | undefined;
  readonly replyTo?: ReplyPreview | undefined;
  readonly reactions?: readonly Reaction[] | undefined;
  readonly delivery?: DeliveryInfo | undefined;
}

export interface SystemItem extends ItemBase {
  readonly type: "system";
  readonly event: SystemEventKind;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly variant?: "default" | "reconciled" | "catchUp" | undefined;
  /** `reconciled`: what changed, already worded (from the sync result). */
  readonly detail?: Msg | MsgRef | undefined;
  /** `catchUp`: how long the viewer was away and what happened. */
  readonly away?: Temporal.Duration | undefined;
  readonly counts?: readonly CatchUpCount[] | undefined;
}

export interface RichCardItem extends ItemBase {
  readonly type: "card";
  /** The card is its own frame (a question): only the card is drawn. */
  readonly bare?: boolean | undefined;
  readonly kind: RichCardKind;
  /** The one accessible summary of the card. */
  readonly summary: TextContent;
  readonly title: TextContent;
  readonly detail?: TextContent | undefined;
  readonly delivery?: DeliveryInfo | undefined;
}

export interface UnreadItem {
  readonly type: "unread";
  readonly id: string;
  readonly count: number;
  /** The viewer was offline for this long and these came meanwhile. */
  readonly away?: Temporal.Duration | undefined;
}

export type FeedItem =
  | MessageItem
  | SystemItem
  | RichCardItem
  | UnreadItem;

/**
 * What the viewer can do with the items of a feed. All optional: an action
 * that is missing is not offered (a spectator has none, a deleted message
 * allows nothing). The caller decides who may edit and when.
 */
export interface FeedActions {
  /** Which messages the viewer may edit (their own, inside the window). */
  readonly canEdit?: ((item: MessageItem) => boolean) | undefined;
  /** Which messages the viewer may delete. Default: their own. */
  readonly canDelete?: ((item: MessageItem) => boolean) | undefined;
  readonly onReact?: ((id: string, emoji: string) => void) | undefined;
  readonly onReply?: ((id: string) => void) | undefined;
  readonly onCopy?: ((id: string) => void) | undefined;
  readonly onEdit?: ((id: string) => void) | undefined;
  readonly onDelete?: ((id: string) => void) | undefined;
  readonly onRetry?: ((id: string) => void) | undefined;
  readonly onFailureDetails?: ((id: string) => void) | undefined;
  readonly onOpenMedia?: ((id: string, index: number) => void) | undefined;
  readonly onRetryUpload?: ((id: string, index: number) => void) | undefined;
  readonly onPlay?: ((id: string) => void) | undefined;
  readonly onPause?: ((id: string) => void) | undefined;
  readonly onSeek?:
    | ((id: string, position: Temporal.Duration) => void)
    | undefined;
  readonly onRate?: ((id: string, rate: 1 | 1.5 | 2) => void) | undefined;
  readonly onOpenLocation?: ((id: string) => void) | undefined;
  readonly onDirections?: ((id: string) => void) | undefined;
  readonly onOpenCard?: ((id: string) => void) | undefined;
  readonly onJump?: ((id: string) => void) | undefined;
}

// -- where the list opens ----------------------------------------------------

/**
 * Where the viewer was in a channel when they looked away: the latest
 * message, or the item at the top of the list and how far its top edge was
 * below the top of the list (negative when it was partly above).
 */
export type FeedPosition =
  | { readonly kind: "latest" }
  | { readonly kind: "item"; readonly id: string; readonly offset: number };

// -- composer ---------------------------------------------------------------

/** The warning of a soft block, such as the Zipped Lip (01 card 59). */
export interface SoftBlock {
  /** Why, in the viewer's words. */
  readonly reason: TextContent;
  /** When it ends on the game clock, if it is running. */
  readonly until?: Temporal.Instant | undefined;
}

/** What the composer needs to record a voice message. */
export interface ComposerVoice {
  readonly source: RecorderSource;
  readonly permission: MicPermission;
  readonly maxDuration?: Temporal.Duration | undefined;
  readonly onRecorded: (
    voice: RecordedVoice,
    info: { readonly limit: boolean },
  ) => void;
  readonly onNeedPermission?: (() => void) | undefined;
  readonly onDiscard?: ((reason: DiscardReason) => void) | undefined;
  readonly onHaptic?: ((kind: VoiceHaptic) => void) | undefined;
  readonly onError?: (() => void) | undefined;
}
