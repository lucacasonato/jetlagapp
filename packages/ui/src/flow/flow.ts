import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

// Types shared by the flow components (04 §5.3).

/** A step the user finished (`done`) or one that needs another look (`error`). */
export type FlowStepStatus = "done" | "error";

export interface FlowStep {
  readonly id: string;
  readonly title: TextContent;
  readonly status?: FlowStepStatus | undefined;
}

/** How one marker of the stepper reads: past, now, ahead, or flagged. */
export type FlowMarkerState = "done" | "current" | "error" | "upcoming";

export function markerState(
  step: FlowStep,
  index: number,
  current: number,
): FlowMarkerState {
  if (step.status === "error") return "error";
  if (index === current) return "current";
  if (step.status === "done" || index < current) return "done";
  return "upcoming";
}

/** The kinds of full-screen moment (04 §5.3). */
export const TAKEOVER_KINDS = [
  "role",
  "start",
  "gameOver",
  "pause",
  "rest",
] as const;

export type TakeoverKind = (typeof TAKEOVER_KINDS)[number];

/** The icon that backs up each kind, so the kind is never colour only. */
export const TAKEOVER_ICONS: Readonly<Record<TakeoverKind, IconName>> = {
  role: "ui.info",
  start: "ui.check",
  gameOver: "game.trophy",
  pause: "time.pause",
  rest: "rest.moon",
};
