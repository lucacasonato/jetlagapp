import { getContext, setContext } from "svelte";

/** What a `StackScreen` tells the `StackHost` it sits in. */
export interface StackHostContext {
  /**
   * The share of the width the top screen has left, 0 to 1, while it is being
   * dragged or settling. `undefined` when it is at rest.
   */
  setDrag(progress: number | undefined): void;
  /**
   * True when nothing below the stack covers the bottom inset (no tab bar), so
   * a screen pads its body for the home indicator itself.
   */
  readonly safeBottom: boolean;
}

const KEY = Symbol("jetlag.stack");

export function setStackHostContext(value: StackHostContext): void {
  setContext(KEY, value);
}

/** The host of the screen, or `undefined` for a screen outside a host. */
export function getStackHostContext(): StackHostContext | undefined {
  return getContext<StackHostContext | undefined>(KEY);
}
