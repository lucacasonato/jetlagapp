// Initials for an avatar without a picture (04 §5.3). Names come in many
// scripts, so this works on graphemes and words, not on UTF-16 units.

function graphemes(text: string, locale: string): string[] {
  const segmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

/**
 * The first letter of the first word and of the last word, in capitals for
 * scripts that have them. A single word gives one letter. Returns an empty
 * string for a blank name.
 */
export function initials(name: string, locale: string): string {
  const words = name.trim().split(/\s+/u).filter((word) => word !== "");
  const first = words[0];
  if (first === undefined) return "";
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  const pick = (word: string) => graphemes(word, locale)[0] ?? "";
  return [pick(first), last === undefined ? "" : pick(last)]
    .join("")
    .toLocaleUpperCase(locale);
}
