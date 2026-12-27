import type { FeedItem } from "./feed.ts";

/** Messages of one author this close together share one name and avatar. */
export const GROUP_WINDOW = Temporal.Duration.from({ minutes: 5 });

/** Whether `item` continues the bubble run of `previous`. */
export function continuesGroup(
  previous: FeedItem | undefined,
  item: FeedItem | undefined,
): boolean {
  if (previous === undefined || item === undefined) return false;
  if (previous.type !== "message" || item.type !== "message") return false;
  if (previous.author.id !== item.author.id) return false;
  if (previous.own !== item.own) return false;
  return Temporal.Duration.compare(item.at.since(previous.at), GROUP_WINDOW) <
      0 &&
    Temporal.Instant.compare(item.at, previous.at) >= 0;
}
