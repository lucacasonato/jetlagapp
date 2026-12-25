import { isMsgRef } from "../msg.ts";
import type { NavItem } from "./types.ts";

/**
 * The tab model the shell sends to the native tab bar (`nav.setTabs`, 05
 * §1.4). It has the shape of the bridge's `NativeTab`, so the shell passes it
 * on as it is. `ui` does not depend on the bridge package.
 */
export interface NativeTabModel {
  readonly id: string;
  /** A catalog key: the native side renders the label itself. */
  readonly messageKey: string;
  /** An icon name from the icon pipeline (04 §2.7). */
  readonly icon: string;
  /** A count, or `null` for none. */
  readonly badge: number | null;
  /** A dot instead of a count: new activity. Used when `badge` is `null`. */
  readonly dot: boolean;
}

/**
 * Turns tab items into the native tab model. A label has to be a message
 * reference, because native code has no resolved text to show.
 *
 * A `dot` badge becomes `badge: null, dot: true`.
 */
export function toNativeTabs(items: readonly NavItem[]): NativeTabModel[] {
  return items.map((item) => {
    if (!isMsgRef(item.label)) {
      throw new Error(
        `Tab "${item.id}": the native tab bar needs a message reference as the label.`,
      );
    }
    return {
      id: item.id,
      messageKey: item.label.key,
      icon: item.icon,
      badge: typeof item.badge === "number" ? item.badge : null,
      dot: item.badge === "dot",
    };
  });
}
