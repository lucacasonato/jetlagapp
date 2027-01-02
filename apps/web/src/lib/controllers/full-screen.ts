// Hides the shell's native tab bar while a full-screen overlay or a modal layer
// (a sheet, a dialog) is open (05 §1.4, 04 §5.3): on iOS a modal sheet covers
// the tab bar, and the web view cannot draw over the native one. The overlays
// register with the app's `FullScreenOverlays`; this follows the state and
// tells the shell. The bar slides away with the
// shell's own animation, the page's bottom inset becomes the home indicator
// alone, and the bar comes back when the last overlay closes.

import type { FullScreenOverlays } from "@jetlag/ui";

/** What the shell needs from `bridge.nav`. */
export interface TabBarPort {
  readonly capabilities: ReadonlySet<string>;
  readonly nav: { setTabBarHidden(hidden: boolean): void };
}

/**
 * Follows the overlays and returns the function that stops. A shell without a
 * native tab bar (the web, Android: both draw the bar in the page) has nothing
 * to hide and gets nothing.
 */
export function connectFullScreenTabBar(
  overlays: FullScreenOverlays,
  port: TabBarPort,
): () => void {
  if (!port.capabilities.has("nav.v1")) return () => {};
  let hidden = overlays.bottomBarHidden;
  if (hidden) port.nav.setTabBarHidden(true);
  const stop = overlays.onBottomBarChange((active) => {
    if (active === hidden) return;
    hidden = active;
    port.nav.setTabBarHidden(active);
  });
  return () => {
    stop();
    // The bar is not left hidden behind an app that no longer follows.
    if (hidden) port.nav.setTabBarHidden(false);
  };
}
