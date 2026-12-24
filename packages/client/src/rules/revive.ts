// Turns the wire strings of a projected event back into Temporal values.
//
// The server writes Instants, Durations and ZonedDateTimes as plain strings
// (05 §2.6.2) and the stream item has no schema for the payload, so the type
// of a string is read from its shape. The three shapes are strict and none
// can be mistaken for the text a player writes: an Instant ends in `Z` after a
// full date and time, a ZonedDateTime ends in a bracketed zone, and a Duration
// is exact units only (`PT5M`, `-PT0.5S`).

const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const ZONED =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?[+-]\d\d:\d\d\[[^\]\s]+\]$/;
const DURATION = /^-?PT(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d{1,9})?S)?$/;

/** The Temporal value a wire string stands for, or `undefined` for any other string. */
export function reviveString(
  text: string,
): Temporal.Instant | Temporal.ZonedDateTime | Temporal.Duration | undefined {
  if (INSTANT.test(text)) return Temporal.Instant.from(text);
  if (ZONED.test(text)) return Temporal.ZonedDateTime.from(text);
  if (DURATION.test(text)) return Temporal.Duration.from(text);
  return undefined;
}

/** Revives every Temporal string in a JSON value. Other values are copied as they are. */
export function reviveWire(json: unknown): unknown {
  if (typeof json === "string") return reviveString(json) ?? json;
  if (Array.isArray(json)) return json.map(reviveWire);
  if (json !== null && typeof json === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(json)) {
      out[key] = reviveWire(value);
    }
    return out;
  }
  return json;
}
