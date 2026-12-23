import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import {
  commitSeed,
  newSeed,
  Rng,
  RngStream,
  SEED_LENGTH,
  seedFromHex,
  seedToHex,
  verifyReveal,
} from "./rng.ts";

const seedOf = (fill: (i: number) => number) =>
  Uint8Array.from({ length: SEED_LENGTH }, (_, i) => fill(i));
const SEQ_SEED = seedOf((i) => i);
const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

const seedArb = fc.uint8Array({
  minLength: SEED_LENGTH,
  maxLength: SEED_LENGTH,
});
const purposeArb = fc.string({ minLength: 1, maxLength: 12 }).filter((s) =>
  !s.includes("\u0000")
);
const counterArb = fc.integer({ min: 0, max: 2 ** 40 });

describe("derivation (golden values from an independent HMAC-SHA256)", () => {
  test("first block", () => {
    const s = new RngStream(SEQ_SEED, "deck.shuffle", 0);
    expect(hex(s.bytes(32))).toBe(
      "6833cde52e33b522d2b49572ff0ccbbcd76969592a9ed8b939fc76502d3e03de",
    );
  });

  test("second block continues the stream", () => {
    const s = new RngStream(SEQ_SEED, "deck.shuffle", 0);
    s.bytes(32);
    expect(hex(s.bytes(32))).toBe(
      "6fef94823044a169bc99662e67da6e6a359ec097ff7f219fcab3ecbab16b8fff",
    );
  });

  test("a new counter gives a new stream", () => {
    const s = new RngStream(SEQ_SEED, "deck.shuffle", 1);
    expect(hex(s.bytes(32))).toBe(
      "71f75beea7b415507f8b3edffc7c55342f639f2f6d6211d4f9a1e05987ed422c",
    );
  });

  test("counters above 2^32 use all eight bytes", () => {
    const s = new RngStream(SEQ_SEED, "x", 2 ** 32 + 5);
    expect(hex(s.bytes(32))).toBe(
      "d4c168874357092b882622522940918b8efeafe964bd5ff2c4c9705101c04fd8",
    );
  });

  test("bytes read in pieces equal bytes read at once", () => {
    const a = new RngStream(SEQ_SEED, "p", 3);
    const b = new RngStream(SEQ_SEED, "p", 3);
    const pieces = [...a.bytes(7), ...a.bytes(40), ...a.bytes(1)];
    expect(pieces).toEqual([...b.bytes(48)]);
  });
});

describe("commit and reveal", () => {
  test("known commitment", () => {
    expect(commitSeed(SEQ_SEED)).toBe(
      "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd",
    );
  });

  test("a revealed seed verifies, any other does not", () => {
    fc.assert(fc.property(seedArb, seedArb, (a, b) => {
      const commitment = commitSeed(a);
      expect(commitment).toMatch(/^[0-9a-f]{64}$/);
      expect(verifyReveal(commitment, a)).toBe(true);
      expect(verifyReveal(commitment.toUpperCase(), a)).toBe(true);
      expect(verifyReveal(commitment, b)).toBe(hex(a) === hex(b));
    }));
  });

  test("hex round trip", () => {
    fc.assert(fc.property(seedArb, (s) => {
      expect(seedFromHex(seedToHex(s))).toEqual(s);
    }));
  });

  test("seeds must be 32 bytes", () => {
    expect(() => commitSeed(new Uint8Array(31))).toThrow(RangeError);
    expect(() => new Rng(new Uint8Array(33))).toThrow(RangeError);
    expect(verifyReveal("00", new Uint8Array(5))).toBe(false);
    expect(() => newSeed(() => new Uint8Array(8))).toThrow(RangeError);
  });

  test("newSeed copies the entropy", () => {
    const src = seedOf(() => 7);
    const seed = newSeed(() => src);
    src.fill(0);
    expect(seed[0]).toBe(7);
  });
});

describe("streams", () => {
  test("property: same inputs give the same stream", () => {
    fc.assert(fc.property(seedArb, purposeArb, counterArb, (seed, p, c) => {
      const a = new Rng(seed).stream(p, c);
      const b = new RngStream(seed, p, c);
      expect(a.bytes(70)).toEqual(b.bytes(70));
    }));
  });

  test("property: purpose and counter separate streams", () => {
    fc.assert(fc.property(seedArb, counterArb, (seed, c) => {
      const base = new RngStream(seed, "a", c).bytes(32);
      expect(new RngStream(seed, "b", c).bytes(32)).not.toEqual(base);
      expect(new RngStream(seed, "a", c + 1).bytes(32)).not.toEqual(base);
    }));
  });

  test("the seed is copied", () => {
    const seed = seedOf(() => 1);
    const s = new RngStream(seed, "p", 0);
    seed.fill(2);
    expect(s.bytes(8)).toEqual(new RngStream(seedOf(() => 1), "p", 0).bytes(8));
  });

  test("rejects bad purpose and counter", () => {
    expect(() => new RngStream(SEQ_SEED, "a\u0000b", 0)).toThrow(RangeError);
    expect(() => new RngStream(SEQ_SEED, "a", -1)).toThrow(RangeError);
    expect(() => new RngStream(SEQ_SEED, "a", 1.5)).toThrow(RangeError);
  });

  test("property: int stays in range", () => {
    fc.assert(fc.property(
      seedArb,
      fc.integer({ min: 1, max: 1000 }),
      (seed, max) => {
        const s = new RngStream(seed, "int", 0);
        for (let i = 0; i < 20; i++) {
          const n = s.int(max);
          expect(Number.isInteger(n) && n >= 0 && n < max).toBe(true);
        }
      },
    ));
    const s = new RngStream(SEQ_SEED, "edge", 0);
    expect(s.int(1)).toBe(0);
    expect(() => s.int(0)).toThrow(RangeError);
    expect(() => s.int(1.5)).toThrow(RangeError);
    expect(s.int(2 ** 32)).toBeLessThan(2 ** 32);
  });

  test("dice cover every face roughly evenly", () => {
    const s = new RngStream(SEQ_SEED, "die", 0);
    const counts = new Array<number>(6).fill(0);
    for (let i = 0; i < 6000; i++) counts[s.die(6) - 1]!++;
    for (const c of counts) {
      expect(c).toBeGreaterThan(850);
      expect(c).toBeLessThan(1150);
    }
  });

  test("property: shuffle is a permutation and leaves the input alone", () => {
    fc.assert(fc.property(
      seedArb,
      counterArb,
      fc.array(fc.integer(), { maxLength: 60 }),
      (seed, c, items) => {
        const copy = [...items];
        const out = new RngStream(seed, "shuffle", c).shuffle(items);
        expect(items).toEqual(copy);
        expect([...out].sort((a, b) => a - b)).toEqual(
          [...items].sort((a, b) => a - b),
        );
        expect(new RngStream(seed, "shuffle", c).shuffle(items)).toEqual(out);
      },
    ));
  });

  test("shuffle is not the identity for a 20-card deck", () => {
    const deck = Array.from({ length: 20 }, (_, i) => i);
    expect(new RngStream(SEQ_SEED, "deck", 0).shuffle(deck)).not.toEqual(deck);
  });

  test("pick returns an element, and fails on an empty list", () => {
    const s = new RngStream(SEQ_SEED, "pick", 0);
    expect(["a", "b", "c"]).toContain(s.pick(["a", "b", "c"]));
    expect(() => s.pick([])).toThrow(RangeError);
  });
});
