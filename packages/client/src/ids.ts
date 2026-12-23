// UUIDv7 for `Idempotency-Key` and outbox request ids (05 §4.3). The server
// accepts only version 7 keys.
import { type LocalClock, type Random } from "./runtime.ts";

const MS_PER_NS = 1_000_000n;

/** A UUIDv7 (RFC 9562): 48 bits of milliseconds, then random bits. */
export function uuidv7(clock: LocalClock, random: Random): string {
  const bytes = new Uint8Array(16);
  random.fill(bytes);
  // The timestamp is the local wall clock. It only orders keys; nothing
  // compares it with the server's.
  let ms = clock.wall().epochNanoseconds / MS_PER_NS;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number(ms & 0xffn);
    ms >>= 8n;
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${
    hex.slice(16, 20)
  }-${hex.slice(20)}`;
}

export const UUID_V7: RegExp =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
