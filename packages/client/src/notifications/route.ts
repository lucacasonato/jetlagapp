// Tap routing (03 §7.1, §1.4). A push carries a route and ids, and the content
// is fetched on open. The shell hands the tap to the web layer through
// `bridge.push.addListener("tap")`; this turns it into an in-app path.
import type { PushTap } from "@jetlag/bridge";

/**
 * The in-app path a tapped notification opens, or `null` when the payload has
 * none worth following. Only same-app absolute paths pass: a payload can't send
 * the app to another origin.
 */
export function tapRoute(tap: Pick<PushTap, "data">): string | null {
  const route = tap.data["route"];
  if (route === undefined) return null;
  if (!route.startsWith("/") || route.startsWith("//")) return null;
  if (route.includes("\\")) return null;
  for (const char of route) {
    if (char.charCodeAt(0) < 0x20) return null;
  }
  return route;
}
