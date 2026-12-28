// Reactions are any emoji, with a quick bar of six (03 §6.2).
import { isEmoji } from "@jetlag/rules";

/** The six in the reaction pill until the player picks their own. */
export const QUICK_REACTIONS: readonly string[] = [
  "\u{1F44D}",
  "\u{1F602}",
  "\u{1F631}",
  "\u{1F525}",
  "\u{1F440}",
  "\u{274C}",
];

/** The longest a reaction may be (SRV-11 `emoji`). */
export const MAX_EMOJI_LENGTH = 32;

/**
 * Whether `text` is one emoji: a flag, a keycap, or a pictograph with its
 * modifiers and joiners. The same check as the server's.
 */
export function isSingleEmoji(text: string): boolean {
  return isEmoji(text);
}
