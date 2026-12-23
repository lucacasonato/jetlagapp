import type { TextContent } from "../msg.ts";

/**
 * An action offered by a container (dialog, banner, toast, empty state). The
 * container draws the button, so the caller passes data only.
 */
export interface ActionSpec {
  readonly label: TextContent;
  readonly onPress?: (() => void) | undefined;
  readonly variant?: "primary" | "secondary" | "text" | "destructive";
  readonly disabled?: boolean;
}

/** The action that gets focus when a dialog opens: the least destructive one. */
export function leastDestructiveIndex(
  actions: readonly (ActionSpec & { readonly cancel?: boolean })[],
): number {
  const cancel = actions.findIndex((action) => action.cancel === true);
  if (cancel >= 0) return cancel;
  const safe = actions.findIndex((action) => action.variant !== "destructive");
  return safe >= 0 ? safe : 0;
}
