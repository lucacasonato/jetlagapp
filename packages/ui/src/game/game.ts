// Shared vocabulary of the game atoms (04 §5.4): sizes, teams, players.

import type { Size } from "@jetlag/rules";
import type { UserText } from "../msg.ts";

export const SIZE_NAMES = ["small", "medium", "large"] as const;
export type SizeName = (typeof SIZE_NAMES)[number];

/** The rules' size letters and the names the components use. */
export const SIZE_OF_NAME: Readonly<Record<SizeName, Size>> = {
  small: "S",
  medium: "M",
  large: "L",
};

export function sizeName(size: Size): SizeName {
  return size === "S" ? "small" : size === "M" ? "medium" : "large";
}

export const SIZE_LETTER_KEYS: Readonly<Record<SizeName, string>> = {
  small: "game.size.letter.small",
  medium: "game.size.letter.medium",
  large: "game.size.letter.large",
};

export const SIZE_SHORT_KEYS: Readonly<Record<SizeName, string>> = {
  small: "game.size.short.small",
  medium: "game.size.short.medium",
  large: "game.size.short.large",
};

export const SIZE_LONG_KEYS: Readonly<Record<SizeName, string>> = {
  small: "game.size.long.small",
  medium: "game.size.long.medium",
  large: "game.size.long.large",
};

/**
 * A team's colour slot (`--wp-sys-team-N-solid`). A team is told apart by its
 * name and by a mark of a different shape per slot, never by colour alone.
 */
export const TEAM_SLOTS = [
  "team.1",
  "team.2",
  "team.3",
  "team.4",
  "team.5",
  "team.6",
] as const;
export type TeamSlot = (typeof TEAM_SLOTS)[number];

export type TeamRole = "hiding" | "seeking" | "spectating";

export interface TeamView {
  readonly id: string;
  readonly name: UserText;
  readonly slot: TeamSlot;
}

export interface PlayerView {
  readonly id: string;
  readonly name: UserText;
  /** Picture URL; initials show without it. */
  readonly src?: string | undefined;
}

export type LocationSharing = "on" | "off" | "unavailable";

/** How fresh a player's location is, for the viewer (`TeamRoster`). */
export type RosterLocation =
  /** A fix this old. */
  | { readonly kind: "seen"; readonly age: Temporal.Duration }
  /** The viewer may see it, and there is none. */
  | { readonly kind: "none" }
  /** Not for the viewer. Nothing is shown. */
  | { readonly kind: "private" };

/** A member in `TeamRoster`. */
export interface RosterPlayer {
  readonly id: string;
  /** User text: the player's display name. */
  readonly name: string;
  /** Picture URL; initials show without it. */
  readonly src?: string | undefined;
  readonly you: boolean;
  readonly host: boolean;
  /** The hider team's location anchor this run. */
  readonly anchor: boolean;
  readonly location: RosterLocation;
}

/** A team in `TeamRoster`. */
export interface RosterTeam {
  readonly id: string;
  /** User text: the team's name. */
  readonly name: string;
  readonly slot: TeamSlot;
  /** The team's side in the current run. */
  readonly role: TeamRole | undefined;
  readonly members: readonly RosterPlayer[];
}

export interface RosterView {
  readonly teams: readonly RosterTeam[];
  /** The viewer can make themself the anchor. */
  readonly canTakeAnchor: boolean;
}
