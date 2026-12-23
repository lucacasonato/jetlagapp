// Temporal values and the strings of HTML date and time inputs (04 §5.2).
// All time props of the picker are Temporal (V2-4); the strings exist only at
// the edge to the input.

export type PickerMode = "date" | "time" | "datetime";

export type PickerValue =
  | Temporal.PlainDate
  | Temporal.PlainTime
  | Temporal.ZonedDateTime;

/** The `type` of the input for a mode. */
export function inputType(
  mode: PickerMode,
): "date" | "time" | "datetime-local" {
  return mode === "datetime" ? "datetime-local" : mode;
}

/**
 * The input's value for a Temporal value, to the minute. A zoned value is
 * shown as the wall time in `timeZone`.
 */
export function toInputValue(
  mode: PickerMode,
  value: PickerValue | undefined,
  timeZone: string,
): string {
  if (value === undefined) return "";
  if (mode === "date" && value instanceof Temporal.PlainDate) {
    return value.toString();
  }
  if (mode === "time" && value instanceof Temporal.PlainTime) {
    return value.toString({ smallestUnit: "minute" });
  }
  if (mode === "datetime" && value instanceof Temporal.ZonedDateTime) {
    return value
      .withTimeZone(timeZone)
      .toPlainDateTime()
      .toString({ smallestUnit: "minute" });
  }
  return "";
}

/** The Temporal value for what the input holds, or `undefined` if it is empty or invalid. */
export function fromInputValue(
  mode: "date",
  text: string,
  timeZone: string,
): Temporal.PlainDate | undefined;
export function fromInputValue(
  mode: "time",
  text: string,
  timeZone: string,
): Temporal.PlainTime | undefined;
export function fromInputValue(
  mode: "datetime",
  text: string,
  timeZone: string,
): Temporal.ZonedDateTime | undefined;
export function fromInputValue(
  mode: PickerMode,
  text: string,
  timeZone: string,
): PickerValue | undefined {
  if (text === "") return undefined;
  try {
    switch (mode) {
      case "date":
        return Temporal.PlainDate.from(text);
      case "time":
        return Temporal.PlainTime.from(text);
      case "datetime":
        // A wall time in a zone can be skipped or repeated by a clock change.
        // `compatible` is what calendars do: a skipped time moves later.
        return Temporal.PlainDateTime.from(text).toZonedDateTime(timeZone, {
          disambiguation: "compatible",
        });
    }
  } catch {
    return undefined;
  }
}
