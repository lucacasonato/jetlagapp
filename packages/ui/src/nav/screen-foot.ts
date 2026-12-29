import { getContext, setContext, type Snippet } from "svelte";
import type { BarAction } from "./types.ts";

/**
 * What a `StackScreen` offers the screens inside it: a place at the bottom,
 * outside the scrolling body, for the screen's actions (`PinnedFoot`).
 */
export interface ScreenFootContext {
  /**
   * Puts `foot` in the screen's pinned area. Returns the function that takes
   * it away again. A later claim replaces an earlier one.
   */
  claim(foot: Snippet): () => void;
  /**
   * Puts `actions` at the end of the screen's top bar (`ScreenActions`),
   * after the ones its props give. Returns the function that takes them away.
   */
  claimActions(actions: readonly BarAction[]): () => void;
}

const KEY = Symbol("jetlag.screenFoot");

export function setScreenFootContext(value: ScreenFootContext): void {
  setContext(KEY, value);
}

/** The screen's pinned area, or `undefined` outside a `StackScreen`. */
export function getScreenFootContext(): ScreenFootContext | undefined {
  return getContext<ScreenFootContext | undefined>(KEY);
}
