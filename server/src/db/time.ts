// Storage codecs for time values (05 §2.6.3). Instants are canonical strings
// (UTC, three fractional digits) so text order is time order. Durations are
// ISO strings, zoned times are RFC 9557 strings. There are no epoch numbers.
import { zDuration, zInstant, zZoned } from "@jetlag/time";
import { z } from "zod";

export const instantToDb = (value: Temporal.Instant): string =>
  z.encode(zInstant, value);
export const instantFromDb = (text: string): Temporal.Instant =>
  z.decode(zInstant, text);

export const durationToDb = (value: Temporal.Duration): string =>
  z.encode(zDuration, value);
export const durationFromDb = (text: string): Temporal.Duration =>
  z.decode(zDuration, text);

export const zonedToDb = (value: Temporal.ZonedDateTime): string =>
  z.encode(zZoned, value);
export const zonedFromDb = (text: string): Temporal.ZonedDateTime =>
  z.decode(zZoned, text);

/** The instant stored next to a zoned time, for scheduling queries. */
export const zonedInstantToDb = (value: Temporal.ZonedDateTime): string =>
  instantToDb(value.toInstant());
