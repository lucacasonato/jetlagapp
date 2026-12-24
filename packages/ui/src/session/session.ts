import type { IconName } from "@jetlag/tokens";
import type { SessionMessage } from "../context/session-messages.ts";

// Vocabulary of the components that show the state of the player's own
// session: the return bar and the location pill (04 §5.3).

/** The state of a game the player is in but has left on screen. */
export const RETURN_STATES = ["live", "paused", "resting"] as const;
export type ReturnState = (typeof RETURN_STATES)[number];

export const RETURN_STATE_MESSAGES: Readonly<
  Record<ReturnState, SessionMessage>
> = {
  live: "returnLive",
  paused: "returnPaused",
  resting: "returnResting",
};

/** What the player's own location is doing (03 §2). */
export const SHARING_STATES = [
  "sharing",
  "stale",
  "notSharing",
  "private",
  "paused",
  "bufferedOffline",
] as const;
export type SharingState = (typeof SHARING_STATES)[number];

export type SharingTone = "success" | "warning" | "danger" | "neutral";

export interface SharingLook {
  readonly tone: SharingTone;
  readonly icon: IconName;
  readonly name: SessionMessage;
}

/**
 * Tone and icon of each state. The label is always text (a state is never
 * colour only), and the icon backs it up.
 */
export const SHARING_LOOKS: Readonly<Record<SharingState, SharingLook>> = {
  sharing: {
    tone: "success",
    icon: "ui.locationPin",
    name: "sharingSharing",
  },
  stale: { tone: "warning", icon: "ui.warning", name: "sharingStale" },
  notSharing: {
    tone: "danger",
    icon: "ui.error",
    name: "sharingNotSharing",
  },
  private: { tone: "neutral", icon: "ui.lock", name: "sharingPrivate" },
  paused: { tone: "neutral", icon: "ui.info", name: "sharingPaused" },
  bufferedOffline: {
    tone: "neutral",
    icon: "ui.info",
    name: "sharingBuffered",
  },
};
