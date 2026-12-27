import type {
  DeliveryInfo,
  FeedAuthor,
  Reaction,
  ReplyPreview,
} from "./feed.ts";

/**
 * What every message shares, whatever it holds: the author, the time,
 * reactions, delivery and the actions. `MessageBubble` draws it and the media,
 * voice and location messages pass their props through to it.
 */
export interface MessageFrameProps {
  readonly author: FeedAuthor;
  readonly own?: boolean | undefined;
  /** Continues the previous bubble of the same author. */
  readonly grouped?: boolean | undefined;
  /** The next bubble continues this run: the avatar waits for the last one. */
  readonly groupedWithNext?: boolean | undefined;
  readonly sentAt: Temporal.Instant;
  readonly edited?: boolean | undefined;
  readonly replyTo?: ReplyPreview | undefined;
  readonly reactions?: readonly Reaction[] | undefined;
  readonly delivery?: DeliveryInfo | undefined;
  readonly onReact?: ((emoji: string) => void) | undefined;
  readonly onReply?: (() => void) | undefined;
  readonly onCopy?: (() => void) | undefined;
  readonly onEdit?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onFailureDetails?: (() => void) | undefined;
  readonly onJumpToReply?: (() => void) | undefined;
  /** A fixed server time for the delivery status, for pictures and tests. */
  readonly now?: Temporal.Instant | undefined;
}
