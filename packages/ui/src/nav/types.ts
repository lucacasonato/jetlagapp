import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";
import type { MenuItem } from "../overlays/menu.ts";

// Navigation content is data, not markup (04 §3.5 rule 1): tab items, titles
// and bar actions are props, so the iOS tab model can be sent to the native
// tab bar.

/** A count, or a dot for "something new" with no number. */
export type NavBadge = number | "dot";

export interface NavItem {
  readonly id: string;
  readonly icon: IconName;
  readonly label: TextContent;
  readonly badge?: NavBadge | undefined;
}

/** One choice of a bar action's menu. */
export type BarMenuItem = MenuItem & { readonly onPress: () => void };

/**
 * An action in a bar: an icon with the name it has for assistive technology.
 * With `menu`, pressing it opens those choices (an add button with two things
 * to add) and `onPress` is not called.
 */
export interface BarAction {
  readonly id: string;
  readonly icon: IconName;
  readonly label: TextContent;
  readonly onPress: () => void;
  readonly menu?: readonly BarMenuItem[] | undefined;
}

/**
 * Who draws the tab bar. `web` draws it in the page. `native` means the shell
 * shows a native tab bar over the web view (iOS), so the web side only
 * reserves the room it covers.
 */
export type NavChrome = "web" | "native";

export const NAV_CHROMES = [
  "web",
  "native",
] as const satisfies readonly NavChrome[];

/** The size class of the window or pane an app shell sits in. */
export type WindowClass = "compact" | "medium" | "expanded";

export const WINDOW_CLASSES = [
  "compact",
  "medium",
  "expanded",
] as const satisfies readonly WindowClass[];

export type StackPresentation = "push" | "modal" | "sheet" | "fullScreen";

export const STACK_PRESENTATIONS = [
  "push",
  "modal",
  "sheet",
  "fullScreen",
] as const satisfies readonly StackPresentation[];

/** `confirm` asks before leaving (a form with unsent changes). */
export type BackBehaviour = "default" | "confirm";

/** The texts of the question a screen asks before it lets the user go back. */
export interface BackConfirm {
  readonly title: TextContent;
  readonly body: TextContent;
  /** The action that leaves. */
  readonly leave: TextContent;
  /** The action that stays, and the one that has focus. */
  readonly stay: TextContent;
}

/** Window width where each class starts, in rem so the font scale moves it. */
export const WINDOW_CLASS_REM = { medium: 37.5, expanded: 52.5 } as const;

/**
 * Window height under which the game strip folds away while the keyboard is
 * open (a phone in landscape), in rem like the width classes.
 */
export const SHORT_WINDOW_REM = 32;

/** The media query for a window under `SHORT_WINDOW_REM`. */
export const shortWindowQuery = (): string =>
  `(max-height: ${SHORT_WINDOW_REM}rem)`;

/** The class of a width in rem. */
export function windowClassFor(widthRem: number): WindowClass {
  if (widthRem >= WINDOW_CLASS_REM.expanded) return "expanded";
  if (widthRem >= WINDOW_CLASS_REM.medium) return "medium";
  return "compact";
}
