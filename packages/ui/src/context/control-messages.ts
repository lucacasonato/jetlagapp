import type { MsgRef } from "../msg.ts";

// Default texts of the action and input components (04 §4.7). A component
// asks for one by name and the messages provider resolves it for the current
// locale, so no component names a key of its own. Texts with parameters (a
// label, a position) are references, resolved where they are shown.

export const CONTROL_KEYS = {
  clear: "common.action.clear",
  cancel: "common.action.cancel",
  back: "common.action.back",
  holdToConfirm: "common.hint.holdToConfirm",
  swipeToConfirm: "common.hint.swipeToConfirm",
  required: "common.field.required",
  counter: "common.field.counter",
  verifying: "common.state.verifying",
  choose: "common.select.choose",
  noMatches: "common.select.noMatches",
  unchecked: "common.checklist.unchecked",
  checked: "common.checklist.checked",
  pass: "common.checklist.pass",
  fail: "common.checklist.fail",
  unknown: "common.checklist.unknown",
  needsEvidence: "common.checklist.needsEvidence",
  computed: "common.checklist.computed",
  limitReached: "a11y.field.limitReached",
  increase: "a11y.stepper.increase",
  decrease: "a11y.stepper.decrease",
  codeDigit: "a11y.codeInput.digit",
  codeCharacter: "a11y.codeInput.character",
  codeComplete: "a11y.codeInput.complete",
  searchResults: "a11y.search.results",
  searchCount: "a11y.search.count",
  close: "common.action.close",
  loading: "common.state.loading",
  retry: "common.action.retry",
} as const;

export type ControlMessage = keyof typeof CONTROL_KEYS;

/** A reference to a default text, with its parameters. */
export function controlRef(
  name: ControlMessage,
  params?: Readonly<Record<string, string | number>>,
): MsgRef {
  const key = CONTROL_KEYS[name];
  return params === undefined ? { key } : { key, params };
}
