// Keyed hashes for secrets that people type or that have few bits (05 §5.5):
// email codes, and the email addresses and networks that rate limits count.
// HMAC-SHA-256 with a key from the config, so a copy of the database cannot
// be used to guess a 6-digit code or to list addresses.

const encoder = new TextEncoder();

export class KeyedHasher {
  readonly #key: Promise<CryptoKey>;

  constructor(secret: string) {
    this.#key = crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }

  /** Lower-case hex. `domain` keeps the uses apart (`code`, `link`, `addr`). */
  async hex(domain: string, ...parts: readonly string[]): Promise<string> {
    const signature = await crypto.subtle.sign(
      "HMAC",
      await this.#key,
      encoder.encode(`${domain}\n${parts.join("\n")}`),
    );
    return Array.from(new Uint8Array(signature))
      .map((b) => b.toString(16).padStart(2, "0")).join("");
  }
}
