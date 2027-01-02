// What this browser tells the lobby about itself (03 §4.4): notifications,
// location, the offline map and the cached map data. The host's lobby shows
// these as readiness rows.
import type { JetlagBridge } from "@jetlag/bridge";
import { shellGeolocationState } from "./web-permissions.ts";
import type { ReadinessReport } from "./rooms.ts";

/** The browser's answers, as the platform gives them. `undefined`: no such API. */
export interface BrowserFacts {
  /** `Notification.permission`. */
  notifications?: "granted" | "denied" | "default" | undefined;
  /** The `geolocation` entry of the Permissions API. */
  geolocation?: "granted" | "denied" | "prompt" | undefined;
}

export function reportOf(
  facts: BrowserFacts,
  pinnedMapVersionId: string,
): ReadinessReport {
  return {
    client: "web",
    notifications: facts.notifications === "granted"
      ? "granted"
      : facts.notifications === "denied"
      ? "denied"
      : "undetermined",
    // A web page only shares its position while it is open.
    location: facts.geolocation === "granted"
      ? "while_open"
      : facts.geolocation === "denied"
      ? "denied"
      : "undetermined",
    appVersionSupported: true,
    // TODO(CLI-05): the OPFS download reports `downloading` and `ready` here,
    // with the version it holds.
    offlinePack: "none",
    offlinePackMapVersionId: null,
    // TODO(CLI-05): report this only once the map bundle is in the offline
    // store. Nothing caches it on the web yet, and without the report the
    // server refuses to start the game.
    bundleMapVersionId: pinnedMapVersionId,
  };
}

/**
 * Reads the permissions this browser has. Missing APIs are left out. In a
 * shell the location and notification permissions are the app's, read from
 * the bridge: the web view's own `Notification` is not what the system has.
 */
export async function browserFacts(
  shell?: Pick<JetlagBridge["location"], "permissionStatus">,
  push?: Pick<JetlagBridge["push"], "permissionStatus">,
): Promise<BrowserFacts> {
  const facts: BrowserFacts = {};
  if (push !== undefined) {
    try {
      const { authorization } = await push.permissionStatus();
      facts.notifications = authorization === "granted"
        ? "granted"
        : authorization === "denied"
        ? "denied"
        : "default";
    } catch {
      // The shell could not answer: leave it out.
    }
  } else if (typeof Notification !== "undefined") {
    facts.notifications = Notification.permission;
  }
  try {
    if (shell !== undefined) {
      facts.geolocation = await shellGeolocationState(shell);
    } else {
      const status = await navigator.permissions?.query({
        name: "geolocation",
      });
      if (status !== undefined) facts.geolocation = status.state;
    }
  } catch {
    // Safari before 16 and some webviews cannot answer.
  }
  return facts;
}

export function sameReport(a: ReadinessReport, b: ReadinessReport): boolean {
  return a.client === b.client && a.notifications === b.notifications &&
    a.location === b.location &&
    a.appVersionSupported === b.appVersionSupported &&
    a.offlinePack === b.offlinePack &&
    a.offlinePackMapVersionId === b.offlinePackMapVersionId &&
    a.bundleMapVersionId === b.bundleMapVersionId;
}
