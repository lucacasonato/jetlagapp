// What the profile views take (V2-17). The controllers make them from the api's
// profile, devices and entitlements (`lib/controllers/profile.ts`).
import type { TextContent } from "@jetlag/ui";

export interface DeviceRow {
  readonly id: string;
  /** What kind of device it is, as text. */
  readonly title: TextContent;
  /** "Active now", "Active 2h ago". */
  readonly activity: TextContent;
  /** The device this page runs on. */
  readonly current: boolean;
}

/** The pages of the settings. */
export type ProfileSection =
  | "account"
  | "unlocks"
  | "preferences"
  | "notifications"
  | "about"
  | "admin";

export type Appearance = "system" | "light" | "dark";
export type UnitsChoice = "metric" | "imperial";

/** One of the player's copies of the game. */
export interface UnlockRow {
  readonly product: "base" | "exp1";
  readonly unlocked: boolean;
  readonly path: string;
}
