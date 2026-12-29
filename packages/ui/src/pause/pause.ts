// View types of the pause and rest components (04 §5.6; 03 §8). The screens
// build them from the game lifecycle state (RULES-04, RULES-05): the open
// pause with its approvals, the rest record and the day-start check.

import type { PauseReason as RulesPauseReason } from "@jetlag/rules";
import type { TextContent } from "../msg.ts";
import type { CountdownKind } from "../time/countdown.ts";

/** Why a player paused the game (RULES-04). Not the reason a timer is frozen. */
export type GamePauseReason = RulesPauseReason;

export const GAME_PAUSE_REASONS = [
  "safety",
  "comfort",
  "technical",
  "other",
] as const satisfies readonly GamePauseReason[];

export const PAUSE_REASON_KEYS: Readonly<Record<GamePauseReason, string>> = {
  safety: "game.pause.reason.safety",
  comfort: "game.pause.reason.comfort",
  technical: "game.pause.reason.technical",
  other: "game.pause.reason.other",
};

/** A clock that is stopped, with the time it stopped at. */
export interface FrozenClock {
  readonly id: string;
  readonly kind: CountdownKind;
  readonly label: TextContent;
  /** What was left (or, for a count-up, what had passed) when it stopped. */
  readonly remaining: Temporal.Duration;
}

/** One line of "Resume needs": a side, or the player who paused. */
export interface ResumeRequirement {
  readonly id: string;
  readonly label: TextContent;
  readonly done: boolean;
  /** Who confirmed, or who could. */
  readonly detail?: TextContent | undefined;
  readonly onNudge?: (() => void) | undefined;
}

/** One team's line of the day-start check. */
export interface DayStartLine {
  readonly id: string;
  readonly team: TextContent;
  /** The player whose confirmation stands for the team, once there is one. */
  readonly confirmedBy?: TextContent | undefined;
  readonly onNudge?: (() => void) | undefined;
  /** The viewer's own team: its confirmed state reads "You confirmed". */
  readonly mine?: boolean | undefined;
}

/** How far the viewer is from the saved position. */
export type PositionCheck =
  | { readonly state: "unknown" }
  | { readonly state: "within" }
  | { readonly state: "outside"; readonly metres: number };
