import { expect, test } from "vitest";
import {
  POW_MAX_BITS,
  powSeed,
  sha256,
  solvePow,
  utf8Bytes,
  verifyPow,
} from "./pow.ts";

// This package has no DOM types: WebCrypto and TextEncoder come from the runtime.
const webcrypto = (globalThis as unknown as {
  crypto: {
    subtle: { digest(name: string, data: Uint8Array): Promise<ArrayBuffer> };
  };
}).crypto;
const TextEncoderOf = (globalThis as unknown as {
  TextEncoder: new () => { encode(text: string): Uint8Array };
}).TextEncoder;

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

test("sha256 matches WebCrypto at every padding boundary", async () => {
  for (const length of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 200, 1000]) {
    const data = new Uint8Array(length).map((_, i) => (i * 31 + length) & 255);
    const expected = new Uint8Array(
      await webcrypto.subtle.digest("SHA-256", data),
    );
    expect(hex(sha256(data))).toBe(hex(expected));
  }
});

test("utf8Bytes agrees with TextEncoder", () => {
  for (const text of ["", "abc", "ä", "€", "日本語", "😀", "a😀b"]) {
    expect(Array.from(utf8Bytes(text))).toEqual(
      Array.from(new TextEncoderOf().encode(text)),
    );
  }
});

test("sha256 of abc is the known value", () => {
  expect(hex(sha256(utf8Bytes("abc")))).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

test("an answer found by the solver verifies, and only for its challenge", () => {
  const challenge = "challenge-one";
  const answer = solvePow(challenge, 10);
  expect(verifyPow(challenge, answer, 10)).toBe(true);
  expect(verifyPow("challenge-two", answer, 10)).toBe(false);
});

test("the solver's hash is the documented hash", async () => {
  const challenge = "documented";
  const answer = solvePow(challenge, 12);
  const input = new Uint8Array(40);
  input.set(powSeed(challenge));
  new DataView(input.buffer).setBigUint64(32, BigInt(answer));
  const digest = new Uint8Array(
    await webcrypto.subtle.digest("SHA-256", input),
  );
  expect(digest[0]).toBe(0);
  expect(digest[1]! >> 4).toBe(0);
});

test("a counter above 32 bits is hashed the same way by both sides", () => {
  const challenge = "big-counter";
  const answer = solvePow(challenge, 4, 2 ** 32 - 3);
  expect(Number(answer)).toBeGreaterThanOrEqual(2 ** 32 - 3);
  expect(verifyPow(challenge, answer, 4)).toBe(true);
  expect(verifyPow(challenge, String(2 ** 32 + 5), 0)).toBe(true);
});

test("malformed answers and out-of-range difficulty are refused", () => {
  expect(verifyPow("c", "", 0)).toBe(false);
  expect(verifyPow("c", "01", 0)).toBe(false);
  expect(verifyPow("c", "-1", 0)).toBe(false);
  expect(verifyPow("c", "1e3", 0)).toBe(false);
  expect(verifyPow("c", "9".repeat(17), 0)).toBe(false);
  expect(() => verifyPow("c", "1", POW_MAX_BITS + 1)).toThrow(RangeError);
  expect(() => solvePow("c", -1)).toThrow(RangeError);
});

test("difficulty zero accepts any well-formed answer", () => {
  expect(verifyPow("c", "0", 0)).toBe(true);
  expect(solvePow("c", 0)).toBe("0");
});
