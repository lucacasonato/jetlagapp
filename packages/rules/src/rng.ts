// Seeded RNG with commit and reveal (01 §8.4).
//
// The server commits `sha256(seed)` when a game starts and reveals the seed
// when it ends. Every shuffle, die roll and random pick comes from
// `HMAC-SHA256(seed, purpose || 0x00 || counter || block)`, so anyone can
// re-derive them from the revealed seed. A correction that re-shuffles uses a
// new counter. Outcomes are still recorded in events and never re-derived on
// replay (01 §2.1); this module is what lets a third party check them.
//
// Message layout: UTF-8 purpose, one 0x00 byte, the counter as 8 bytes big
// endian, the block index as 4 bytes big endian. Purposes must not contain
// U+0000.
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

export const SEED_LENGTH = 32;

/** A 32-byte secret. Keep it server-side until the game ends. */
export type Seed = Uint8Array;

/** Lowercase hex of `sha256(seed)`. Safe to publish at game start. */
export type SeedCommitment = string;

/** Builds a seed from caller-supplied entropy, e.g. `crypto.getRandomValues`. */
export function newSeed(entropy: (length: number) => Uint8Array): Seed {
  const seed = entropy(SEED_LENGTH);
  if (seed.length !== SEED_LENGTH) {
    throw new RangeError(`entropy must return ${SEED_LENGTH} bytes`);
  }
  return Uint8Array.from(seed);
}

export function commitSeed(seed: Seed): SeedCommitment {
  assertSeed(seed);
  return bytesToHex(sha256(seed));
}

/** True when `seed` is the one behind `commitment`. */
export function verifyReveal(
  commitment: SeedCommitment,
  seed: Seed,
): boolean {
  if (seed.length !== SEED_LENGTH) return false;
  return commitSeed(seed) === commitment.toLowerCase();
}

export function seedToHex(seed: Seed): string {
  assertSeed(seed);
  return bytesToHex(seed);
}

export function seedFromHex(hex: string): Seed {
  const seed = hexToBytes(hex);
  assertSeed(seed);
  return seed;
}

function assertSeed(seed: Seed): void {
  if (seed.length !== SEED_LENGTH) {
    throw new RangeError(`seed must be ${SEED_LENGTH} bytes`);
  }
}

/** Deterministic random numbers for one `(seed, purpose, counter)`. */
export class RngStream {
  readonly #seed: Seed;
  readonly #prefix: Uint8Array;
  #block = 0;
  #buffer: Uint8Array = new Uint8Array(0);
  #position = 0;

  constructor(seed: Seed, purpose: string, counter: number) {
    assertSeed(seed);
    if (purpose.includes("\u0000")) {
      throw new RangeError("purpose must not contain U+0000");
    }
    if (!Number.isSafeInteger(counter) || counter < 0) {
      throw new RangeError("counter must be a non-negative safe integer");
    }
    this.#seed = Uint8Array.from(seed);
    const name = utf8ToBytes(purpose);
    const prefix = new Uint8Array(name.length + 1 + 8 + 4);
    prefix.set(name, 0);
    // prefix[name.length] stays 0x00.
    const view = new DataView(prefix.buffer);
    view.setUint32(name.length + 1, Math.floor(counter / 2 ** 32));
    view.setUint32(name.length + 5, counter % 2 ** 32);
    this.#prefix = prefix;
  }

  #refill(): void {
    const message = Uint8Array.from(this.#prefix);
    new DataView(message.buffer).setUint32(message.length - 4, this.#block);
    this.#block += 1;
    this.#buffer = hmac(sha256, this.#seed, message);
    this.#position = 0;
  }

  /** The next `length` bytes of the stream. */
  bytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      if (this.#position >= this.#buffer.length) this.#refill();
      out[i] = this.#buffer[this.#position++] as number;
    }
    return out;
  }

  uint32(): number {
    const b = this.bytes(4);
    return new DataView(b.buffer).getUint32(0);
  }

  /** Uniform integer in `[0, maxExclusive)`, without modulo bias. */
  int(maxExclusive: number): number {
    if (
      !Number.isInteger(maxExclusive) || maxExclusive < 1 ||
      maxExclusive > 2 ** 32
    ) {
      throw new RangeError("maxExclusive must be an integer in [1, 2^32]");
    }
    if (maxExclusive === 1) return 0;
    const limit = 2 ** 32 - (2 ** 32 % maxExclusive);
    for (;;) {
      const x = this.uint32();
      if (x < limit) return x % maxExclusive;
    }
  }

  /** A die with `sides` faces: an integer in `[1, sides]`. */
  die(sides: number): number {
    return this.int(sides) + 1;
  }

  /** A uniform element. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("nothing to pick from");
    return items[this.int(items.length)] as T;
  }

  /** A shuffled copy (Fisher-Yates). The input is not changed. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  }
}

/** Derives streams from one seed. */
export class Rng {
  readonly #seed: Seed;

  constructor(seed: Seed) {
    assertSeed(seed);
    this.#seed = Uint8Array.from(seed);
  }

  stream(purpose: string, counter: number): RngStream {
    return new RngStream(this.#seed, purpose, counter);
  }
}
