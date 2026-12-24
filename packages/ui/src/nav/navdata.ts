// Gallery data for the navigation stories: tab sets from the fixtures.

import { navMessages } from "@jetlag/fixtures/messages";
import type { NavItem } from "./types.ts";

/** The in-game tabs, with a count and a dot. */
export function gameTabs(badges = true): NavItem[] {
  return [
    { id: "map", icon: "nav.map", label: navMessages.tab.map },
    {
      id: "cards",
      icon: "nav.cards",
      label: navMessages.tab.cards,
      ...(badges ? { badge: "dot" as const } : {}),
    },
    {
      id: "chat",
      icon: "nav.chat",
      label: navMessages.tab.chat,
      ...(badges ? { badge: 3 } : {}),
    },
    { id: "me", icon: "nav.me", label: navMessages.tab.me },
  ];
}

/** Tabs with long labels and a large count, for wrapping and overflow. */
export function longTabs(): NavItem[] {
  return [
    { id: "map", icon: "nav.map", label: navMessages.tab.long },
    { id: "chat", icon: "nav.chat", label: navMessages.tab.chat, badge: 120 },
    { id: "me", icon: "nav.me", label: navMessages.tab.long },
  ];
}
