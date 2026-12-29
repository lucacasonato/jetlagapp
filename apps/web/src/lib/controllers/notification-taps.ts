// Where a tapped notification opens (03 §1.4, §7.1). A push carries a route and
// ids, and every platform reports a tap the same way: the web service worker
// posts it to a window, the iOS and Android shells hand it over the bridge
// (`push.tap`), on a cold start as well (the shells keep a tap until a listener
// is added). `AppRoot` goes where this says.
//
// A person who is signed out is not handled here on purpose: the route goes to
// the router like any link, and the layout sends a screen that needs an
// account to Welcome and keeps the route to come back to after sign-in
// (`routes/+layout.ts`, `return-to.ts`).
import type { PushTap } from "@jetlag/bridge";
import { tapRoute } from "@jetlag/client";
import { screenForPath } from "../screens.ts";

/**
 * The path to open for a tap, or `null` for a tap that opens nothing (a route
 * that is not a path of this app). A path the app has no screen for, such as
 * a screen of a newer version, opens the start instead of an error page.
 */
export function tapDestination(tap: Pick<PushTap, "data">): string | null {
  const route = tapRoute(tap);
  if (route === null) return null;
  return screenForPath(route) === undefined ? "/" : route;
}
