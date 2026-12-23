// fast-check arbitraries for Temporal values. Tests only.
// They build values from calendar fields, never from epoch numbers.
import * as fc from "fast-check";

export const ZONES = [
  "UTC",
  "Europe/Zurich",
  "America/New_York",
  "Asia/Kolkata",
  "Pacific/Auckland",
  "Australia/Lord_Howe",
] as const;

const dateTimeFields = fc.record({
  year: fc.integer({ min: 1970, max: 2200 }),
  month: fc.integer({ min: 1, max: 12 }),
  day: fc.integer({ min: 1, max: 28 }),
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.integer({ min: 0, max: 59 }),
  second: fc.integer({ min: 0, max: 59 }),
  millisecond: fc.integer({ min: 0, max: 999 }),
});

export const instantArb: fc.Arbitrary<Temporal.Instant> = dateTimeFields.map((
  f,
) => Temporal.PlainDateTime.from(f).toZonedDateTime("UTC").toInstant());

export const zonedArb: fc.Arbitrary<Temporal.ZonedDateTime> = fc.tuple(
  dateTimeFields,
  fc.constantFrom(...ZONES),
).map(([f, zone]) =>
  Temporal.PlainDateTime.from({ ...f, millisecond: 0 }).toZonedDateTime(zone, {
    disambiguation: "compatible",
  })
);

/** Exact duration up to about 40 days, whole milliseconds, balanced to hours. */
export const durationArb: fc.Arbitrary<Temporal.Duration> = fc.record({
  hours: fc.integer({ min: 0, max: 999 }),
  minutes: fc.integer({ min: 0, max: 59 }),
  seconds: fc.integer({ min: 0, max: 59 }),
  milliseconds: fc.integer({ min: 0, max: 999 }),
}).map((f) => Temporal.Duration.from(f));

export const plainTimeArb: fc.Arbitrary<Temporal.PlainTime> = fc.record({
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.integer({ min: 0, max: 59 }),
  second: fc.integer({ min: 0, max: 59 }),
}).map((f) => Temporal.PlainTime.from(f));
