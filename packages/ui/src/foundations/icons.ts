import type { IconName } from "@jetlag/tokens";

/**
 * Icons that point a direction and mirror in right-to-left text (04 §2.7:
 * back, forward, reply, send, thermometer arrows). Add the names here when
 * the icons land.
 */
export const DIRECTIONAL_ICONS: ReadonlySet<IconName> = new Set<IconName>([
  "ui.chevronRight",
  "nav.back",
  "nav.backArrow",
]);
