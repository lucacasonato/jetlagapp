// Ids, invite tokens and join codes (03 §4.3).
import { base64urlEncode } from "../drivers/push-crypto.ts";

function randomText(bytes: number): string {
  return base64urlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** A typed id with 128 random bits, such as `rom_…`. */
export function newRoomId(prefix: "rom" | "tem" | "inv" | "mbr"): string {
  return `${prefix}_${randomText(16)}`;
}

/** The secret of an invite link: 192 random bits. */
export function newInviteToken(): string {
  return randomText(24);
}

/** No 0, O, 1, I or L: they are read out loud and typed from a screen. */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_LENGTH = 6;

/** Six random characters of `CODE_ALPHABET`, without bias. */
export function newJoinCode(): string {
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let out = "";
  while (out.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte >= limit) continue;
      out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      if (out.length === CODE_LENGTH) break;
    }
  }
  return out;
}

/** `K7P2QM` as `K7P-2QM`. */
export function formatJoinCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/**
 * The code a person typed, or `null` if the text is not shaped like one.
 * Case, spaces and the dash do not matter.
 */
export function normalizeJoinCode(text: string): string | null {
  const code = text.replace(/[\s-]/g, "").toUpperCase();
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}
