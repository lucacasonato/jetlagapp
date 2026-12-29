// The props the Feed tab view takes (V2-17). The feed controller builds these
// from the game's snapshot; the view knows nothing of where they come from.
import type {
  AttachmentItem,
  CurseState,
  CurseTimer,
  FeedItem,
  FeedPosition,
  MediaItem,
  ReplyPreview,
  SeekerQuestion,
  SoftBlock,
  TextContent,
} from "@jetlag/ui";
import type { RedactorView } from "./redact.ts";

export interface ChannelView {
  readonly id: string;
  readonly kind: "everyone" | "seekers" | "team";
  readonly unread: number;
}

/** The media viewer's content: the pictures of one message. */
export interface ViewerView {
  readonly items: readonly MediaItem[];
  readonly index: number;
}

/** A cast curse as the feed's card shows it. */
export interface FeedCurse {
  readonly name: TextContent;
  readonly text: TextContent;
  readonly state: CurseState;
  readonly timers: readonly CurseTimer[];
  readonly viewer: "hider" | "seeker";
}

export interface FeedViewState {
  readonly channels: readonly ChannelView[];
  readonly channel: string;
  readonly items: readonly FeedItem[];
  /** The question behind each question card, by item id. */
  readonly questions: ReadonlyMap<string, SeekerQuestion>;
  /** The curse behind each curse card, by item id. */
  readonly curses: ReadonlyMap<string, FeedCurse>;
  readonly canPost: boolean;
  readonly disabledReason: TextContent | undefined;
  readonly softBlock: SoftBlock | undefined;
  readonly offline: boolean;
  readonly replyTo: ReplyPreview | undefined;
  /** The viewer is rewriting this message. */
  readonly editing: { readonly id: string; readonly text: string } | undefined;
  readonly attachments: readonly AttachmentItem[];
  /** The first time a hider records into a channel seekers read. */
  readonly voiceHint: boolean;
  /**
   * A hider writing where seekers read: pictures are picked on the page, so
   * the redactor can hide details in them.
   */
  readonly pageAttach: boolean;
  /** The redactor, open on an attached picture. */
  readonly redactor: RedactorView | undefined;

  readonly viewer: ViewerView | undefined;
  /** What the last action could not do, in words. */
  readonly notice: TextContent | undefined;
  /** The server's reason a message was not accepted, for its details. */
  readonly failure:
    | {
      readonly id: string;
      readonly text: TextContent;
      /**
       * Set when one of the message's files can't be sent: it can be added
       * again, or (with words or another file) the message sent without it.
       */
      readonly file?: { readonly canSendWithout: boolean } | undefined;
    }
    | undefined;
  /**
   * Words put back into the composer (a message whose file is added again).
   * `n` counts up with each one, so the screen sets them once.
   */
  readonly restore?:
    | { readonly n: number; readonly channel: string; readonly text: string }
    | undefined;
  /** Whether the viewer may share a place in this channel. */
  readonly canShareLocation: boolean;
  /** Where the list opens when no "new messages" line stands in it. */
  readonly start: FeedPosition;
  /** Counts the times the viewer came to the tab: the list opens anew. */
  readonly visit: number;
}

/** One entry of the outbox screen, with its server error worded. */
export type { PendingIntent } from "@jetlag/ui";
