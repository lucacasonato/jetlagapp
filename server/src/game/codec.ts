// JSON codec for game state and event payloads. Rules types hold Temporal
// values, which JSON cannot carry. They are written as one-key objects with the
// canonical strings of 05 §2.6.2 (`{"$instant": "2026-12-22T18:11:00.000Z"}`),
// so storage never holds epoch numbers. No schema is needed per machine.
import type { Json } from "../db/event-store.ts";
import { zSignedDuration } from "@jetlag/time";
import { z } from "zod";
import {
  instantFromDb,
  instantToDb,
  zonedFromDb,
  zonedToDb,
} from "../db/time.ts";

// A duration in an event can be negative (a reminder `-PT2M` before a deadline).
const durationToDb = (value: Temporal.Duration): string =>
  z.encode(zSignedDuration, value);
const durationFromDb = (text: string): Temporal.Duration =>
  z.decode(zSignedDuration, text);

const isPlain = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Throws a `TypeError` for anything that has no JSON form (Map, Date, NaN, ...). */
export function encodeJson(value: unknown): Json {
  if (value === null) return null;
  switch (typeof value) {
    case "boolean":
    case "string":
      return value;
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("cannot encode a non-finite number");
      }
      return value;
    case "object":
      break;
    default:
      throw new TypeError(`cannot encode a ${typeof value}`);
  }
  if (value instanceof Temporal.Instant) {
    return { $instant: instantToDb(value) };
  }
  if (value instanceof Temporal.ZonedDateTime) {
    return { $zoned: zonedToDb(value) };
  }
  if (value instanceof Temporal.Duration) {
    return { $duration: durationToDb(value) };
  }
  if (Array.isArray(value)) return value.map(encodeJson);
  if (!isPlain(value)) {
    throw new TypeError("cannot encode a non-plain object");
  }
  const out: Record<string, Json> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    if (key.startsWith("$")) {
      throw new TypeError(`keys starting with $ are reserved: ${key}`);
    }
    out[key] = encodeJson(item);
  }
  return out;
}

/** Inverse of `encodeJson`. */
export function decodeJson(json: Json): unknown {
  if (json === null || typeof json !== "object") return json;
  if (Array.isArray(json)) return json.map(decodeJson);
  const keys = Object.keys(json);
  if (keys.length === 1) {
    const [key] = keys as [string];
    const text = (json as Record<string, Json>)[key];
    if (typeof text === "string") {
      if (key === "$instant") return instantFromDb(text);
      if (key === "$zoned") return zonedFromDb(text);
      if (key === "$duration") return durationFromDb(text);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(json)) {
    out[key] = decodeJson(item);
  }
  return out;
}
