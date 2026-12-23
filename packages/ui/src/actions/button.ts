// The vocabulary of the action components (04 §5.2, §3.3).

export const BUTTON_VARIANTS = [
  "primary",
  "secondary",
  "tertiary",
  "destructive",
  "ghost",
] as const;

export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];

/** `hero` is the largest target (`--wp-size-target-hero`). */
export const BUTTON_SIZES = ["md", "lg", "hero"] as const;

export type ButtonSize = (typeof BUTTON_SIZES)[number];

/** How an action is guarded (04 §5.2). */
export const CONFIRM_MODES = ["none", "hold", "twoStep"] as const;

export type ConfirmMode = (typeof CONFIRM_MODES)[number];

/** How long a hold takes by default, in milliseconds (04 §5.2). */
export const DEFAULT_HOLD_MS = 600;
