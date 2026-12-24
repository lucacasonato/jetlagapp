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
 * A team's colour slot. There are no team colour tokens yet (04 §2.2), so a
 * team is told apart by its name and by a mark of a different shape per slot,
 * never by colour alone.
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
