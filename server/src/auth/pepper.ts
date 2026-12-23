// Keyed hashes for the unlock bank (05 §6.4). Answers are normalised, then
// hashed with HMAC-SHA256 under a pepper that only the server holds. Every
// pepper has an id (`kid`), and each bank row remembers the one it was hashed
// with, so a new pepper can be added without rehashing the bank.
import type { UnlockPeppers } from "../config.ts";
import { base64urlDecode } from "../drivers/push-crypto.ts";

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return Array.from(
    new Uint8Array(bytes),
    (b) => b.toString(16).padStart(2, "0"),
  )
    .join("");
}

export class PepperSet {
  readonly current: string;
  readonly #keys = new Map<string, Promise<CryptoKey>>();

  constructor(config: UnlockPeppers) {
    this.current = config.current;
    for (const [kid, key] of Object.entries(config.keys)) {
      this.#keys.set(
        kid,
        crypto.subtle.importKey(
          "raw",
          base64urlDecode(key) as BufferSource,
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        ),
      );
    }
  }

  has(kid: string): boolean {
    return this.#keys.has(kid);
  }

  async #mac(kid: string, message: string): Promise<string> {
    const key = await this.#keys.get(kid);
    if (key === undefined) throw new Error("unlock.pepper_missing");
    return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  }

  /** `HMAC(pepper[kid], profileVersion || normalized)`, as lower-case hex. */
  answer(
    kid: string,
    profileVersion: number,
    normalized: string,
  ): Promise<string> {
    return this.#mac(kid, `a:${profileVersion}:${normalized}`);
  }

  /**
   * Fingerprint of a whole bank row (position, answer, alternates) for diffs.
   * `alternates` are normalised and sorted by the caller.
   */
  row(
    kid: string,
    profileVersion: number,
    edition: string,
    position: string,
    normalized: string,
    alternates: readonly string[],
  ): Promise<string> {
    return this.#mac(
      kid,
      `r:${profileVersion}:${edition}:${position}:${normalized}:${
        alternates.join(",")
      }`,
    );
  }
}
