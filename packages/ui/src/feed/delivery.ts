import type { DeliveryInfo } from "./feed.ts";

// What `DeliveryStatus` shows for an outbox item (04 §5.9.12). Pure, so the
// ladder is tested without a page. Each step adds signal and none is colour
// only; the component gives every one a glyph and words.

/** A send that finishes faster than this shows nothing (no flicker). */
export const SENDING_QUIET = Temporal.Duration.from({ seconds: 2 });
/** The check after delivery stays this long, then the item is quiet. */
export const DELIVERED_SHOWN = Temporal.Duration.from({ seconds: 2 });

export type DeliveryView =
  /** Nothing to show. */
  | { readonly kind: "quiet" }
  /** Sending, for longer than the quiet period. */
  | { readonly kind: "sending"; readonly urgent: boolean }
  /** Queued, with no deadline: chat, reactions. */
  | { readonly kind: "queued" }
  /** Queued while a deadline runs: an answer, a curse cost. */
  | { readonly kind: "urgent"; readonly deadline: Temporal.Instant }
  /** Queued after the deadline: it counts when the server gets it. */
  | { readonly kind: "late" }
  | { readonly kind: "failed" }
  | { readonly kind: "delivered" };

const elapsed = (since: Temporal.Instant | undefined, now: Temporal.Instant) =>
  since === undefined ? undefined : now.since(since);

const under = (
  value: Temporal.Duration | undefined,
  limit: Temporal.Duration,
) => value !== undefined && Temporal.Duration.compare(value, limit) < 0;

export function deliveryView(
  info: DeliveryInfo,
  now: Temporal.Instant,
): DeliveryView {
  const running = info.deadline !== undefined &&
    Temporal.Instant.compare(info.deadline, now) > 0;
  switch (info.state) {
    case "delivered":
      return under(elapsed(info.deliveredAt, now), DELIVERED_SHOWN)
        ? { kind: "delivered" }
        : { kind: "quiet" };
    case "sending":
      return under(elapsed(info.queuedAt, now), SENDING_QUIET)
        ? { kind: "quiet" }
        : { kind: "sending", urgent: running };
    case "queued":
      if (info.deadline === undefined) return { kind: "queued" };
      return running
        ? { kind: "urgent", deadline: info.deadline }
        : { kind: "late" };
    case "failed":
      return { kind: "failed" };
  }
}

/** Whether the item is waiting on a deadline, for the outbox order. */
export const isUrgent = (
  info: Pick<DeliveryInfo, "deadline">,
  now: Temporal.Instant,
): boolean =>
  info.deadline !== undefined &&
  Temporal.Instant.compare(info.deadline, now) > 0;
