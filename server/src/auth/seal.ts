// AES-GCM boxes with a key derived (HKDF) from a secret that is not in the
// database. `info` names what the box is for, so keys of different uses
// differ even for one secret.
//
// - The answer to a refresh request, so a retry can get it again (05 §5.4).
//   The key comes from the secret of the old refresh token, so the database
//   alone cannot open it: only someone who presents the old token can.
// - The Apple refresh token at rest (`apple-token.ts`), under `AUTH_SECRET`.
import { base64urlDecode, base64urlEncode } from "../drivers/push-crypto.ts";

const encoder = new TextEncoder();
const INFO = encoder.encode("jetlag/refresh-replay/v1");

async function deriveKey(
  secret: string,
  sessionId: string,
  info: BufferSource,
): Promise<CryptoKey> {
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
      salt: encoder.encode(sessionId),
      info,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** `base64url(iv || ciphertext)`. `aad` is authenticated, not stored. */
export async function seal(
  secret: string,
  sessionId: string,
  aad: string,
  plaintext: string,
  info: BufferSource = INFO,
): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: encoder.encode(aad) },
      await deriveKey(secret, sessionId, info),
      encoder.encode(plaintext),
    ),
  );
  const out = new Uint8Array(iv.length + body.length);
  out.set(iv);
  out.set(body, iv.length);
  return base64urlEncode(out);
}

/** The plaintext, or `null` if the secret or `aad` are wrong. */
export async function unseal(
  secret: string,
  sessionId: string,
  aad: string,
  sealed: string,
  info: BufferSource = INFO,
): Promise<string | null> {
  try {
    const bytes = base64urlDecode(sealed);
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.slice(0, 12),
        additionalData: encoder.encode(aad),
      },
      await deriveKey(secret, sessionId, info),
      bytes.slice(12),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
