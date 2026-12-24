import type { ActionSpec } from "../internal/actions.ts";

export interface DialogAction extends ActionSpec {
  /** Closes the dialog without doing anything: the safe choice. */
  readonly cancel?: boolean;
  /** Leave the dialog open after the press (for work that is still going). */
  readonly keepOpen?: boolean;
}
