import type { SyncState } from "@jetlag/client";

/** What `ConnectionStatusBanner` shows for a sync state (03 §9.5). */
export function bannerState(
  state: SyncState,
): "online" | "reconnecting" | "offline" | "maintenance" {
  switch (state.kind) {
    case "live":
    case "catching_up":
      return "online";
    case "reconnecting":
      return "reconnecting";
    case "offline":
      return "offline";
    case "server_unavailable":
      return "maintenance";
  }
}
