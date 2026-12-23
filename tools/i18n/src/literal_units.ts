// The one list of messages allowed to hold a literal number and unit. Both the
// content check (`content.ts`) and the catalog lint (`lint.ts`) read it.

/**
 * Messages that still hold a literal number and unit, because the catalog has
 * no value for it. Each one is listed in `content/en/REVIEW_NOTES.md` (section
 * "Numbers the catalog does not hold"). Remove an entry once the catalog has
 * the value and the message uses an argument. A stale entry fails the check.
 */
export const KNOWN_LITERAL_UNITS: ReadonlySet<string> = new Set([
  "card.curse_cairn.text",
  "card.curse_ransom_note.clarification",
  "card.x_curse_runner.clarification",
  "card.x_curse_strider.text",
  "card.x_curse_okaihau_express.clarification",
  "question.measuring.coastline.clarification",
  "question.measuring.high_speed_line.clarification",
  "question.photo.biggest_water_in_zone.clarification",
  "question.photo.tallest_mountain_from_station.clarification",
]);
