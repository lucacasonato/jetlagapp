// Reactions are any emoji, with a quick bar of six (03 §6.2).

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

const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;

/**
 * Whether `text` is one emoji: a single grapheme that holds a pictograph or a
 * flag. This only guards the custom field. The server checks it again.
 */
export function isSingleEmoji(text: string): boolean {
  if (text === "" || text.length > MAX_EMOJI_LENGTH) return false;
  const segments = [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" })
      .segment(text),
  ];
  return segments.length === 1 && PICTOGRAPH.test(text);
}
