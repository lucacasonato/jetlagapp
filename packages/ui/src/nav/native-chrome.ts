// Connects the shell's native navigation chrome (05 §1.4) to the router and to
// the back chain. `ui` does not depend on the bridge package: these functions
// take the parts of `JetlagBridge` they use, and the real bridge fits.

import {
  backCancel,
  backCommit,
  backProgress,
  handleBack,
  subscribeBackWanted,
} from "./back.ts";
import type { BackEdge } from "./back.ts";
import { toNativeTabs } from "./native-tabs.ts";
import type { NativeTabModel } from "./native-tabs.ts";
import type { NavItem } from "./types.ts";

interface Subscription {
  remove(): void;
}

/** What the tab bar needs from `bridge.nav`. */
export interface NativeTabsPort {
  readonly capabilities: ReadonlySet<string>;
  readonly nav: {
    setTabs(tabs: NativeTabModel[]): void;
    select(id: string): void;
    setTabBarHidden(hidden: boolean): void;
    addListener(
      event: "tabSelect" | "tabReselect",
      callback: (payload: { id: string }) => void,
    ): Subscription;
  };
}

/** What back needs from `bridge.nav`. */
export interface NativeBackPort {
  readonly capabilities: ReadonlySet<string>;
  readonly nav: {
    exitApp(): void;
    setBackHandled(handled: boolean): void;
    addListener(
      event: "back" | "backCommit" | "backCancel",
      callback: () => void,
    ): Subscription;
    addListener(
      event: "backProgress",
      callback: (payload: { progress: number; edge: BackEdge }) => void,
    ): Subscription;
  };
}

/** True when the shell draws the tab bar (the iOS shell). */
export function hasNativeTabs(
  port: Pick<NativeTabsPort, "capabilities">,
): boolean {
  return port.capabilities.has("nav.v1");
}

export interface NativeTabsHandlers {
  /** A tab other than the selected one was tapped: the router navigates. */
  onSelect(id: string): void;
  /** The selected tab was tapped again: scroll to top, or pop to the root. */
  onReselect(id: string): void;
}

export interface NativeTabsController {
  /** Sends the tab set and badges. Call again when either changes. */
  setItems(items: readonly NavItem[]): void;
  /** Shows a tab as selected, for route changes the bar did not cause. */
  select(id: string): void;
  /** Hides the bar (a full-screen camera) or brings it back. */
  setHidden(hidden: boolean): void;
  dispose(): void;
}

/**
 * Drives the native tab bar from the router. Returns `null` where the shell
 * has no native bar: the app then draws `TabBar` or `NavigationBar` itself.
 */
export function connectNativeTabs(
  port: NativeTabsPort,
  handlers: NativeTabsHandlers,
): NativeTabsController | null {
  if (!hasNativeTabs(port)) return null;
  const subscriptions = [
    port.nav.addListener("tabSelect", ({ id }) => handlers.onSelect(id)),
    port.nav.addListener("tabReselect", ({ id }) => handlers.onReselect(id)),
  ];
  return {
    setItems: (items) => port.nav.setTabs(toNativeTabs(items)),
    select: (id) => port.nav.select(id),
    setHidden: (hidden) => port.nav.setTabBarHidden(hidden),
    dispose() {
      for (const subscription of subscriptions) subscription.remove();
      // Nothing to show once the router is gone.
      port.nav.setTabs([]);
    },
  };
}

/**
 * Forwards the shell's back events to the back chain (`handleBack` and the
 * predictive back functions). What nobody handled leaves the app. It also
 * tells the shell whether the chain would take a back request
 * (`wantsBack()`): the shell sends events only then, and otherwise moves the
 * app to the background itself (the system would finish the activity). Returns
 * `null` where the shell has no back events (iOS, web), else the function
 * that unsubscribes.
 */
export function connectNativeBack(port: NativeBackPort): (() => void) | null {
  if (!port.capabilities.has("nav.back.v1")) return null;
  const { nav } = port;
  const leaveUnlessHandled = (result: "handled" | "default") => {
    if (result === "default") nav.exitApp();
  };
  const subscriptions = [
    nav.addListener("back", () => leaveUnlessHandled(handleBack())),
    nav.addListener(
      "backProgress",
      ({ progress, edge }) => backProgress(progress, edge),
    ),
    nav.addListener("backCommit", () => leaveUnlessHandled(backCommit())),
    nav.addListener("backCancel", () => backCancel()),
  ];
  const stopWanted = subscribeBackWanted((wanted) =>
    nav.setBackHandled(wanted)
  );
  return () => {
    stopWanted();
    for (const subscription of subscriptions) subscription.remove();
    // The shell goes back to the system's back handling.
    nav.setBackHandled(false);
  };
}
