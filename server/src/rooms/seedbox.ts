// Seals the RNG seed of a game (05 §2.3, 01 §8.4). The seed is secret until
// the game ends: it decides the hiding order and every shuffle. The database
// holds only AES-GCM ciphertext, under a key derived from `AUTH_SECRET` and
// the game id.
import { type Seed, seedFromHex, seedToHex } from "@jetlag/rules";

const encoder = new TextEncoder();
const INFO = encoder.encode("jetlag/game-seed/v1");

async function deriveKey(secret: string, gameId: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(gameId),
      info: INFO,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** `iv || ciphertext`. The game id is authenticated, so a row cannot be moved. */
export async function sealSeed(
  secret: string,
  gameId: string,
  seed: Seed,
): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(gameId) },
      await deriveKey(secret, gameId),
      encoder.encode(seedToHex(seed)),
    ),
  );
  const out = new Uint8Array(iv.length + body.length);
  out.set(iv);
  out.set(body, iv.length);
  return out;
}

/** The seed, or `null` when the key or the game id are wrong. */
export async function openSeed(
  secret: string,
  gameId: string,
  sealed: Uint8Array,
): Promise<Seed | null> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: sealed.slice(0, 12),
        additionalData: encoder.encode(gameId),
      },
      await deriveKey(secret, gameId),
      sealed.slice(12),
    );
    return seedFromHex(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}
