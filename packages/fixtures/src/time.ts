// Fixed time anchors. Fixtures never read a clock. Everything is relative to
// `FIXTURE_EPOCH`, so values are the same on every run.
//
// Temporal values are built when a function is called, never at import time,
// so a gallery can `await loadTemporal()` after importing this package.
import { FakeClock } from "@jetlag/time";

/** The zone of the small synthetic map. */
export const FIXTURE_TIME_ZONE = "Europe/Zurich";

/** "Now" in fixtures: 2026-06-13 09:00 Zurich (CEST). */
export function fixtureEpoch(): Temporal.Instant {
  return Temporal.Instant.from("2026-06-13T07:00:00Z");
}

/** `fixtureEpoch()` in the fixture zone. */
export function fixtureEpochZoned(): Temporal.ZonedDateTime {
  return fixtureEpoch().toZonedDateTimeISO(FIXTURE_TIME_ZONE);
}

/** A clock that starts at the fixture epoch and moves only by hand. */
export function fixtureClock(): FakeClock {
  return new FakeClock(fixtureEpoch());
}

/**
 * DST transition days in Europe/Zurich, as local noon on the day, for
 * `ZonedTime` stories. The shift happens at 02:00 / 03:00 local time.
 */
export function dstTransitionDays(): {
  readonly springForward: Temporal.ZonedDateTime;
  readonly fallBack: Temporal.ZonedDateTime;
} {
  return {
    springForward: Temporal.ZonedDateTime.from(
      `2026-03-29T12:00:00[${FIXTURE_TIME_ZONE}]`,
    ),
    fallBack: Temporal.ZonedDateTime.from(
      `2026-10-25T12:00:00[${FIXTURE_TIME_ZONE}]`,
    ),
  };
}
