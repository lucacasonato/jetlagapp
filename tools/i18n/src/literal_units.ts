// The one list of messages allowed to hold a literal number and unit. Both the
// content check (`content.ts`) and the catalog lint (`lint.ts`) read it.

/**
 * Messages that hold a literal number and unit on purpose, because it is prose
 * and not a game value: an example inside a sentence, a lyric. A number the
 * game uses (a duration, a distance, a speed, a zoom factor) must be a catalog
 * value that the message takes as an argument. Each entry is listed in
 * `content/en/REVIEW_NOTES.md` (section "Numbers kept as prose"). Remove an
 * entry once the message has no literal number and unit. A stale entry fails
 * the check.
 */
export const KNOWN_LITERAL_UNITS: ReadonlySet<string> = new Set([
  "card.curse_ransom_note.clarification",
  "card.x_curse_strider.text",
  "card.x_curse_okaihau_express.clarification",
]);
