// The storage encoding of game state and event payloads, as the server writes
// it (`server/src/game/codec.ts`): Temporal values are one-key objects with
// the canonical strings of 05 §2.6.2. A test in the server keeps both in step.
import { zDuration, zInstant, zZoned } from "@jetlag/time";
import { z } from "zod";

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

const isPlain = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Inverse of `encodeJson`. */
export function decodeJson(json: Json): unknown {
  if (json === null || typeof json !== "object") return json;
  if (Array.isArray(json)) return json.map(decodeJson);
  const keys = Object.keys(json);
  if (keys.length === 1) {
    const [key] = keys as [string];
    const text = (json as Record<string, Json>)[key];
    if (typeof text === "string") {
      if (key === "$instant") return z.decode(zInstant, text);
      if (key === "$zoned") return z.decode(zZoned, text);
      if (key === "$duration") return z.decode(zDuration, text);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(json)) {
    out[key] = decodeJson(item);
  }
  return out;
}

/** Throws a `TypeError` for anything that has no JSON form. */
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
    return { $instant: z.encode(zInstant, value) };
  }
  if (value instanceof Temporal.ZonedDateTime) {
    return { $zoned: z.encode(zZoned, value) };
  }
  if (value instanceof Temporal.Duration) {
    return { $duration: z.encode(zDuration, value) };
  }
  if (Array.isArray(value)) return value.map(encodeJson);
  if (!isPlain(value)) throw new TypeError("cannot encode a non-plain object");
  const out: Record<string, Json> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    out[key] = encodeJson(item);
  }
  return out;
}

/** JSON with sorted keys, so equal values give equal text. */
export function canonical(json: Json): string {
  if (json === null || typeof json !== "object") return JSON.stringify(json);
  if (Array.isArray(json)) return `[${json.map(canonical).join(",")}]`;
  const object = json as Record<string, Json>;
  return `{${
    Object.keys(object).sort().map((k) =>
      `${JSON.stringify(k)}:${canonical(object[k]!)}`
    ).join(",")
  }}`;
}

/** Paths where two JSON values differ. Values are never part of the result. */
export function differences(
  a: Json,
  b: Json,
  limit = 20,
  path = "$",
  out: string[] = [],
): string[] {
  if (out.length >= limit || canonical(a) === canonical(b)) return out;
  const bothObjects = typeof a === "object" && a !== null &&
    typeof b === "object" && b !== null &&
    Array.isArray(a) === Array.isArray(b);
  if (!bothObjects) {
    out.push(path);
    return out;
  }
  if (Array.isArray(a)) {
    const other = b as readonly Json[];
    const length = Math.max(a.length, other.length);
    for (let i = 0; i < length && out.length < limit; i++) {
      if (i >= a.length || i >= other.length) out.push(`${path}[${i}]`);
      else differences(a[i]!, other[i]!, limit, `${path}[${i}]`, out);
    }
    return out;
  }
  const x = a as Record<string, Json>;
  const y = b as Record<string, Json>;
  for (
    const key of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()
  ) {
    if (out.length >= limit) break;
    if (!(key in x) || !(key in y)) out.push(`${path}.${key}`);
    else differences(x[key]!, y[key]!, limit, `${path}.${key}`, out);
  }
  return out;
}
