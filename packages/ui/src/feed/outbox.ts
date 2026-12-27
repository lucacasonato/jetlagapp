import type { IconName } from "@jetlag/tokens";
import type { MsgRef, TextContent } from "../msg.ts";

// What the outbox sheet lists (04 §5.9.12). The client's outbox (CLI-02b)
// holds the records; the screen turns each into one of these, with its
// summary already worded.

export const PENDING_KINDS = [
  "chat",
  "reaction",
  "media",
  "voice",
  "answer",
  "question",
  "curse",
  "evidence",
  "other",
] as const;
export type PendingKind = (typeof PENDING_KINDS)[number];

export const PENDING_ICONS: Readonly<Record<PendingKind, IconName>> = {
  chat: "feed.send",
  reaction: "feed.smile",
  media: "feed.image",
  voice: "feed.mic",
  answer: "feed.send",
  question: "category.radar",
  curse: "card.curse",
  evidence: "category.photo",
  other: "sync.cloud",
};

export interface PendingIntent {
  readonly id: string;
  readonly kind: PendingKind;
  /** What it is, in a few words: "Message to Everyone". */
  readonly summary: TextContent;
  /** What it holds: the words of a message, or "Photo". */
  readonly preview?: TextContent | undefined;
  readonly queuedAt: Temporal.Instant;
  /** A running deadline pins it to the top. */
  readonly deadline?: Temporal.Instant | undefined;
  readonly attempts: number;
  readonly nextRetryAt?: Temporal.Instant | undefined;
  readonly state: "queued" | "sending" | "failed";
  /** `failed`: the server's error, with its params (V2-6). */
  readonly problem?: MsgRef | undefined;
  /** Only some kinds can be dropped by the user, such as chat drafts. */
  readonly discardable: boolean;
}

const deadlineRunning = (item: PendingIntent, now: Temporal.Instant) =>
  item.deadline !== undefined &&
  Temporal.Instant.compare(item.deadline, now) > 0;

/**
 * Deadline-bound items first, soonest deadline first, then the rest oldest
 * first. The sort is stable, so equal items keep their order.
 */
export function orderOutbox(
  items: readonly PendingIntent[],
  now: Temporal.Instant,
): PendingIntent[] {
  return items.map((item, index) => ({ item, index })).sort((a, b) => {
    const au = deadlineRunning(a.item, now);
    const bu = deadlineRunning(b.item, now);
    if (au !== bu) return au ? -1 : 1;
    if (au && bu) {
      const byDeadline = Temporal.Instant.compare(
        a.item.deadline!,
        b.item.deadline!,
      );
      if (byDeadline !== 0) return byDeadline;
    }
    const byAge = Temporal.Instant.compare(a.item.queuedAt, b.item.queuedAt);
    return byAge !== 0 ? byAge : a.index - b.index;
  }).map(({ item }) => item);
}

export type OutboxState = "empty" | "pending" | "sending" | "failed";

/** The state of the whole list: failed beats sending beats pending. */
export function outboxState(items: readonly PendingIntent[]): OutboxState {
  if (items.length === 0) return "empty";
  if (items.some((item) => item.state === "failed")) return "failed";
  if (items.some((item) => item.state === "sending")) return "sending";
  return "pending";
}
