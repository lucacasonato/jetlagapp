import type { MessagesContext } from "../context/messages.ts";
import type { NavItem } from "./types.ts";

/**
 * What an item's badge says for assistive technology ("3 new"), or
 * `undefined` for no badge. The badge itself is hidden from them, and this
 * text is added to the item's name, so it reads "Chat 3 new".
 */
export function navBadgeStatus(
  messages: MessagesContext,
  item: Pick<NavItem, "badge">,
): string | undefined {
  const badge = item.badge;
  if (badge === undefined || badge === 0) return undefined;
  return badge === "dot"
    ? messages.resolve(messages.ui.newActivity)
    : messages.resolve({
      key: "a11y.nav.badgeCount",
      params: { count: badge },
    });
}
