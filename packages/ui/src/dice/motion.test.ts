import { expect, test } from "vitest";
import {
  CoinMotion,
  DIE_IDLE,
  DieMotion,
  FACE_REST,
  faceLight,
  frontFace,
  nextAngle,
  showsHeads,
} from "./motion.ts";

const STEP = 1 / 60;

function runUntilDone(
  m: { at(t: number): unknown; done: boolean },
  from: number,
): number {
  let t = from;
  while (!m.done && t < from + 10) {
    t += STEP;
    m.at(t);
  }
  return t;
}

test("each rest pose turns its face to the viewer", () => {
  for (const face of [1, 2, 3, 4, 5, 6]) {
    expect(frontFace(FACE_REST[face]!)).toBe(face);
  }
});

test("nextAngle keeps turning forward and lands on the rest angle", () => {
  expect(nextAngle(10, 0, 90)).toBe(360);
  expect(nextAngle(370, 180, 90)).toBe(540);
  expect(nextAngle(-20, -90, 0)).toBe(270);
});

test("the die lands on the result, however long the server took", () => {
  for (const wait of [0, 0.12, 0.4, 1.3]) {
    for (const face of [1, 2, 3, 4, 5, 6]) {
      const die = new DieMotion();
      die.throw();
      let t = 0;
      while (t < wait) {
        t += STEP;
        die.at(t);
      }
      die.settle(face);
      t = runUntilDone(die, t);
      expect(die.done).toBe(true);
      expect(frontFace(die.at(t + STEP).o)).toBe(face);
      // A throw settles within about a second.
      expect(t - wait).toBeLessThan(1.6);
    }
  }
});

test("a typed-in roll drops the resting die onto the face", () => {
  const die = new DieMotion(DIE_IDLE);
  die.settle(5);
  const t = runUntilDone(die, 0);
  expect(frontFace(die.at(t + STEP).o)).toBe(5);
});

test("the die rests on the table at the end and never goes below it", () => {
  const die = new DieMotion();
  die.throw();
  let t = 0;
  for (; t < 0.3; t += STEP) expect(die.at(t).lift).toBeGreaterThanOrEqual(0);
  die.settle(3);
  for (; !die.done; t += STEP) expect(die.at(t).lift).toBeGreaterThanOrEqual(0);
  expect(die.at(t).lift).toBe(0);
});

test("face light stays between 0 and 1", () => {
  for (const o of [DIE_IDLE, FACE_REST[2]!, { x: 33, y: 71, z: 140 }]) {
    for (const v of Object.values(faceLight(o))) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  }
});

test("the coin lands on the result side, tossed or typed in", () => {
  for (const side of ["heads", "tails"] as const) {
    for (const wait of [0, 0.2, 0.9]) {
      const coin = new CoinMotion();
      coin.toss();
      let t = 0;
      while (t < wait) {
        t += STEP;
        coin.at(t);
      }
      coin.settle(side);
      t = runUntilDone(coin, t);
      expect(showsHeads(coin.at(t + STEP).flip)).toBe(side === "heads");
    }
    const typed = new CoinMotion("heads");
    typed.settle(side);
    const t = runUntilDone(typed, 0);
    expect(showsHeads(typed.at(t + STEP).flip)).toBe(side === "heads");
  }
});

test("a coin face is only readable when it is the result side", () => {
  for (let wait = 0; wait < 2; wait += 0.013) {
    for (const side of ["heads", "tails"] as const) {
      const coin = new CoinMotion();
      coin.toss();
      let t = 0;
      while (t < wait) {
        t += STEP;
        expect(coin.at(t).legible).toBe(0);
      }
      coin.settle(side);
      while (!coin.done) {
        t += STEP;
        const p = coin.at(t);
        const facing = Math.abs(Math.cos((p.flip * Math.PI) / 180)) > 0.2;
        if (p.legible > 0 && facing) {
          expect(showsHeads(p.flip)).toBe(side === "heads");
        }
      }
    }
  }
});

test("the settle continues from the current pose and only slows down", () => {
  for (const wait of [0.05, 0.2, 0.45, 0.9, 1.7]) {
    for (const face of [1, 2, 3, 4, 5, 6]) {
      const die = new DieMotion();
      die.throw();
      let t = 0;
      let prev = die.at(0);
      let before = 0;
      while (t < wait) {
        t += STEP;
        const p = die.at(t);
        before = Math.max(
          before,
          Math.abs(p.o.x - prev.o.x),
          Math.abs(p.o.y - prev.o.y),
        );
        prev = p;
      }
      die.settle(face);
      while (!die.done) {
        t += STEP;
        const p = die.at(t);
        const step = Math.max(
          Math.abs(p.o.x - prev.o.x),
          Math.abs(p.o.y - prev.o.y),
        );
        expect(step).toBeLessThanOrEqual(before + 0.5);
        expect(Math.abs(p.lift - prev.lift)).toBeLessThan(0.2);
        prev = p;
      }
    }
  }
  for (const wait of [0.05, 0.2, 0.45, 0.9, 1.7]) {
    for (const side of ["heads", "tails"] as const) {
      const coin = new CoinMotion();
      coin.toss();
      let t = 0;
      let prev = coin.at(0);
      let before = 0;
      while (t < wait) {
        t += STEP;
        const p = coin.at(t);
        before = Math.max(before, Math.abs(p.flip - prev.flip));
        prev = p;
      }
      coin.settle(side);
      while (!coin.done) {
        t += STEP;
        const p = coin.at(t);
        expect(Math.abs(p.flip - prev.flip)).toBeLessThanOrEqual(before + 0.5);
        expect(Math.abs(p.lift - prev.lift)).toBeLessThan(0.1);
        prev = p;
      }
    }
  }
});
