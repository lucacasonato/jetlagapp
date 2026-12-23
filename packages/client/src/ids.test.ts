import { expect, test } from "vitest";
import { UUID_V7, uuidv7 } from "./ids.ts";
import { fixedRandom, ManualTime, seconds } from "./testing.ts";

test("uuidv7 has version 7, the RFC variant, and the clock's milliseconds", () => {
  const time = new ManualTime();
  const id = uuidv7(time, fixedRandom(0));
  expect(id).toMatch(UUID_V7);
  const ms = BigInt(`0x${id.slice(0, 8)}${id.slice(9, 13)}`);
  expect(ms).toBe(time.wall().epochNanoseconds / 1_000_000n);
});

test("keys made later sort later", () => {
  const time = new ManualTime();
  const a = uuidv7(time, fixedRandom(0));
  time.advance(seconds(1));
  const b = uuidv7(time, fixedRandom(0));
  expect(a < b).toBe(true);
});

test("random bits differ between keys", () => {
  const time = new ManualTime();
  const random = {
    unit: () => 0,
    fill: (bytes: Uint8Array) => {
      crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
    },
  };
  expect(uuidv7(time, random)).not.toBe(uuidv7(time, random));
});
