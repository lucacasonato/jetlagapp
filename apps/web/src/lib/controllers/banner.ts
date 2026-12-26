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

/**
 * Whether the connection banner may show at all: a connection is expected, or
 * changes wait in the outbox (the banner then says they are saved on the
 * device). Otherwise it is not mounted, so leaving a game while offline does
 * not flash "Back online".
 */
export function bannerShown(expected: boolean, pending: number): boolean {
  return expected || pending > 0;
}
