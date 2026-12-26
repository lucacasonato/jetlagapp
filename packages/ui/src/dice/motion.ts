// Motion of the die and the coin: a small physics model the views sample once
// per frame. It makes no random numbers and never picks a face: the settle
// targets the face it is given (the result).
//
// Angles are degrees, times seconds. Heights are in units of the object's own
// size, so the view scales them with CSS.

/** Euler angles in the order of CSS `rotateX() rotateY() rotateZ()`. */
export interface Orientation {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

type Vec3 = readonly [number, number, number];

const RAD = Math.PI / 180;

/**
 * Cube orientation that turns each face to the viewer. The faces sit like a
 * real die: 1 front, 6 back, 2 top, 5 bottom, 3 right, 4 left (opposite faces
 * add up to 7).
 */
export const FACE_REST: Readonly<Record<number, Orientation>> = {
  1: { x: 0, y: 0, z: 0 },
  2: { x: -90, y: 0, z: 0 },
  3: { x: 0, y: -90, z: 0 },
  4: { x: 0, y: 90, z: 0 },
  5: { x: 90, y: 0, z: 0 },
  6: { x: 0, y: 180, z: 0 },
};

/** Outward normal of each face before rotation (CSS axes: y points down). */
export const FACE_NORMAL: Readonly<Record<number, Vec3>> = {
  1: [0, 0, 1],
  2: [0, -1, 0],
  3: [1, 0, 0],
  4: [-1, 0, 0],
  5: [0, 1, 0],
  6: [0, 0, -1],
};

/** The idle die rests turned half way between two faces, so neither reads as a result. */
export const DIE_IDLE: Orientation = { x: 0, y: -21, z: 0 };

/** Rotate a vector by CSS `rotateX(x) rotateY(y) rotateZ(z)`. */
export function rotate(o: Orientation, v: Vec3): Vec3 {
  const [cx, sx] = [Math.cos(o.x * RAD), Math.sin(o.x * RAD)];
  const [cy, sy] = [Math.cos(o.y * RAD), Math.sin(o.y * RAD)];
  const [cz, sz] = [Math.cos(o.z * RAD), Math.sin(o.z * RAD)];
  // Z first, then Y, then X (the matrix product Rx·Ry·Rz).
  const x1 = cz * v[0] - sz * v[1];
  const y1 = sz * v[0] + cz * v[1];
  const z1 = v[2];
  const x2 = cy * x1 + sy * z1;
  const z2 = -sy * x1 + cy * z1;
  const y3 = cx * y1 - sx * z2;
  const z3 = sx * y1 + cx * z2;
  return [x2, y3, z3];
}

/** The face that points most towards the viewer. */
export function frontFace(o: Orientation): number {
  let best = 1;
  let bestZ = -Infinity;
  for (const face of [1, 2, 3, 4, 5, 6]) {
    const z = rotate(o, FACE_NORMAL[face]!)[2];
    if (z > bestZ) {
      bestZ = z;
      best = face;
    }
  }
  return best;
}

/** Light from the upper left, in front. */
const LIGHT: Vec3 = (() => {
  const v: Vec3 = [-0.35, -0.6, 0.72];
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
})();

/** The camera looks down at the table from the front right. */
export const DIE_VIEW: Orientation = { x: -18, y: -24, z: 0 };

/**
 * How lit each face is, 0 (in shade) to 1 (facing the light), for the
 * cube's orientation seen through the camera. The view darkens each face by
 * this.
 */
export function faceLight(o: Orientation): Record<number, number> {
  const out: Record<number, number> = {};
  for (const face of [1, 2, 3, 4, 5, 6]) {
    const n = rotate(DIE_VIEW, rotate(o, FACE_NORMAL[face]!));
    const d = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
    out[face] = Math.max(0, Math.min(1, 0.5 + 0.5 * d));
  }
  return out;
}

/** A sample of the motion, for one frame. */
export interface Pose {
  readonly o: Orientation;
  /** Height above the table, in object sizes. */
  readonly lift: number;
  /** Angular speed, degrees per second, for motion blur. */
  readonly spin: number;
}

/** Smallest angle ≥ `from + min` that equals `rest` modulo 360. */
export function nextAngle(from: number, rest: number, min: number): number {
  const base = from + min;
  const k = Math.ceil((base - rest) / 360);
  return rest + 360 * k;
}

/**
 * Where a turn at `speed` (degrees per second) can stop over `time` seconds
 * while only slowing down: the furthest angle that equals `rest` modulo 360
 * within two thirds of `speed × time` (beyond that the Hermite curve would
 * speed up first). If none fits, the next such angle.
 */
export function slowingTarget(
  from: number,
  rest: number,
  speed: number,
  time: number,
): number {
  const reach = from + (2 / 3) * Math.abs(speed) * time;
  const k = Math.floor((reach - rest) / 360);
  const best = rest + 360 * k;
  return best > from ? best : nextAngle(from, rest, 0);
}

/** Cubic Hermite from 0 to `d`, start speed `v` (units per T), end speed 0. */
function hermite(s: number, v: number, d: number): number {
  const s2 = s * s;
  const s3 = s2 * s;
  return v * (s3 - 2 * s2 + s) + d * (-2 * s3 + 3 * s2);
}

/** A damped rock after landing, as a fraction of its amplitude. */
function rock(t: number, freq: number, decay: number): number {
  return Math.exp(-t / decay) * Math.sin(2 * Math.PI * freq * t);
}

const GRAVITY = 30; // object sizes per s², tuned to look right at ~70px
const HOP = 4.2; // launch speed of each hop while the die waits
const RESTITUTION = 0.42;

/** Times and peak speeds of the bounces after a drop from `lift` at `vy`. */
function bounces(lift: number, vy: number): number[] {
  // Time to the next contact from the current state (vy > 0 is upwards).
  const first = (vy + Math.sqrt(vy * vy + 2 * GRAVITY * lift)) / GRAVITY;
  const out = [first];
  let v = Math.sqrt(vy * vy + 2 * GRAVITY * lift) * RESTITUTION;
  while (v > 0.6) {
    out.push((2 * v) / GRAVITY);
    v *= RESTITUTION;
  }
  return out;
}

/**
 * The die: it hops and tumbles while it waits for a result, and on `settle`
 * it decelerates onto the result face over its last bounces, then rocks
 * still. Sample it with `at(t)`; `done` is set once it is at rest.
 */
export class DieMotion {
  #o: Orientation;
  // Tumbling turns about the two axes that show faces; the third stays put.
  #w: Vec3 = [820, 610, 0];
  #lift = 0;
  #vy = 0;
  #t = 0;
  #settle:
    | {
      start: number;
      from: Orientation;
      to: Orientation;
      v: Vec3;
      dur: number;
      turn: number;
      hops: number[];
      lift: number;
      vy: number;
    }
    | undefined;
  #done = false;

  constructor(start: Orientation = DIE_IDLE) {
    this.#o = start;
  }

  get done(): boolean {
    return this.#done;
  }

  /** Throw the die: it leaves the table and keeps hopping until `settle`. */
  throw(): void {
    this.#done = false;
    this.#settle = undefined;
    this.#vy = HOP * 1.25;
  }

  /** Land on `face`. Call while tumbling, or at rest for a short drop. */
  settle(face: number): void {
    const rest = FACE_REST[face];
    if (rest === undefined) return;
    if (this.#settle !== undefined && !this.#done) return;
    this.#done = false;
    const airborne = this.#lift > 0 || this.#vy > 0;
    if (!airborne) this.#vy = HOP * 0.8;
    const hops = bounces(this.#lift, this.#vy);
    const dur = hops.reduce((a, b) => a + b, 0) + 0.05;
    const w = airborne ? this.#w : [700, 520, 0] as Vec3;
    // The turn may run a little past the last bounce: the die rolls to a stop
    // on the table. Each axis keeps turning the way it turns now and only
    // slows down.
    const turn = dur + 0.35;
    const to: Orientation = {
      x: slowingTarget(this.#o.x, rest.x, w[0], turn),
      y: slowingTarget(this.#o.y, rest.y, w[1], turn),
      z: w[2] === 0
        ? nextAngle(this.#o.z, rest.z, 0)
        : slowingTarget(this.#o.z, rest.z, w[2], turn),
    };
    this.#settle = {
      start: this.#t,
      from: this.#o,
      to,
      v: w,
      dur,
      turn,
      hops,
      lift: this.#lift,
      vy: this.#vy,
    };
  }

  /** Advance to time `t` (seconds since the motion started). */
  at(t: number): Pose {
    const dt = Math.min(0.05, Math.max(0, t - this.#t));
    this.#t = t;
    const s = this.#settle;
    if (s === undefined) {
      if (this.#vy === 0 && this.#lift === 0) {
        return { o: this.#o, lift: 0, spin: 0 };
      }
      // Tumbling: free hops with no loss, constant spin.
      this.#vy -= GRAVITY * dt;
      this.#lift += this.#vy * dt;
      if (this.#lift <= 0) {
        this.#lift = 0;
        this.#vy = HOP;
      }
      this.#o = {
        x: this.#o.x + this.#w[0] * dt,
        y: this.#o.y + this.#w[1] * dt,
        z: this.#o.z + this.#w[2] * dt,
      };
      return { o: this.#o, lift: this.#lift, spin: Math.hypot(...this.#w) };
    }
    const local = t - s.start;
    const lift = liftAt(local, s.lift, s.vy, s.hops);
    const settleEnd = s.turn;
    const rockLen = 0.4;
    if (local >= settleEnd + rockLen) {
      this.#done = true;
      this.#o = s.to;
      this.#lift = 0;
      this.#vy = 0;
      return { o: s.to, lift: 0, spin: 0 };
    }
    if (local < settleEnd) {
      const u = local / settleEnd;
      const ax = (i: 0 | 1 | 2, a: number, b: number) =>
        a + hermite(u, s.v[i] * settleEnd, b - a);
      const o = {
        x: ax(0, s.from.x, s.to.x),
        y: ax(1, s.from.y, s.to.y),
        z: ax(2, s.from.z, s.to.z),
      };
      const k = 1 - u;
      return {
        o,
        lift: Math.max(0, lift),
        spin: Math.hypot(...s.v) * k * k,
      };
    }
    // Rocking on the table: a small tip about the horizontal axes.
    const r = rock(local - settleEnd, 3.2, 0.12);
    return {
      o: { x: s.to.x + 7 * r, y: s.to.y - 4 * r, z: s.to.z },
      lift: 0,
      spin: 0,
    };
  }
}

/** Height over the settle: the first fall, then decaying bounces. */
function liftAt(
  t: number,
  lift0: number,
  vy0: number,
  hops: readonly number[],
): number {
  const first = hops[0] ?? 0;
  if (t < first) return lift0 + vy0 * t - (GRAVITY * t * t) / 2;
  let start = first;
  for (let i = 1; i < hops.length; i++) {
    const len = hops[i]!;
    if (t < start + len) {
      const v = (GRAVITY * len) / 2;
      const u = t - start;
      return v * u - (GRAVITY * u * u) / 2;
    }
    start += len;
  }
  return 0;
}

/** A sample of the coin, for one frame. */
export interface CoinPose {
  /** Turn about the horizontal axis, degrees. 0 shows heads. */
  readonly flip: number;
  /** Small tilt about the vertical axis while it wobbles, degrees. */
  readonly tilt: number;
  /** Height towards the viewer, in diameters. */
  readonly lift: number;
  /** Angular speed, degrees per second, for motion blur. */
  readonly spin: number;
  /**
   * How readable the struck faces are, 0 to 1. A spinning coin is a blur;
   * the faces only come into focus in the last quarter turn onto the
   * result, so a face caught mid-spin never reads as a result.
   */
  readonly legible: number;
}

/** Legibility for `left` degrees still to turn before the result. */
function legibleFor(left: number): number {
  return Math.max(0, Math.min(1, 1 - Math.abs(left) / 90));
}

/** The turn that shows a side: heads 0, tails 180 (modulo 360). */
export function sideAngle(side: "heads" | "tails"): number {
  return side === "heads" ? 0 : 180;
}

/** Whether a turn shows heads (the face towards the viewer). */
export function showsHeads(flip: number): boolean {
  return Math.cos(flip * RAD) >= 0;
}

/** How lit the visible face is at a turn, 0 to 1. The light is above. */
export function coinLight(flip: number): number {
  const ny = -Math.sin(flip * RAD);
  const nz = Math.cos(flip * RAD);
  const d = Math.abs(ny * -0.6 + nz * 0.8);
  return Math.max(0, Math.min(1, 0.3 + 0.7 * d));
}

const COIN_G = 8; // diameters per s²
const COIN_TOSS = 3.4; // launch speed, diameters per s
const COIN_SPIN = 1500; // degrees per s

/**
 * The coin: tossed towards the viewer, spinning end over end. If the result
 * is late it hangs at the top of the toss, still spinning. On `settle` it
 * falls, slows onto the side it is given, lands, bounces once and wobbles.
 */
export class CoinMotion {
  #flip = 0;
  #lift = 0;
  #vy = 0;
  #t = 0;
  #spin = 0;
  #apex: number | undefined;
  #shownLift = 0;
  #settle:
    | {
      start: number;
      from: number;
      to: number;
      v: number;
      fall: number;
      lift: number;
      vy: number;
    }
    | undefined;
  #done = false;

  constructor(side: "heads" | "tails" = "heads") {
    this.#flip = sideAngle(side);
  }

  get done(): boolean {
    return this.#done;
  }

  toss(): void {
    this.#done = false;
    this.#settle = undefined;
    this.#apex = undefined;
    this.#vy = COIN_TOSS;
    this.#spin = COIN_SPIN;
  }

  settle(side: "heads" | "tails"): void {
    if (this.#settle !== undefined && !this.#done) return;
    this.#done = false;
    if (this.#lift <= 0 && this.#vy <= 0) {
      // At rest (a typed-in result): a short toss.
      this.#vy = COIN_TOSS * 0.7;
      this.#spin = COIN_SPIN * 0.8;
    }
    if (this.#apex !== undefined) {
      this.#vy = 0;
      this.#lift = this.#shownLift;
    }
    const fall =
      (this.#vy + Math.sqrt(this.#vy ** 2 + 2 * COIN_G * this.#lift)) /
      COIN_G;
    const to = slowingTarget(this.#flip, sideAngle(side), this.#spin, fall);
    this.#settle = {
      start: this.#t,
      from: this.#flip,
      to,
      v: this.#spin,
      fall,
      lift: this.#lift,
      vy: this.#vy,
    };
  }

  at(t: number): CoinPose {
    const dt = Math.min(0.05, Math.max(0, t - this.#t));
    this.#t = t;
    const s = this.#settle;
    if (s === undefined) {
      if (this.#vy === 0 && this.#lift === 0) {
        return { flip: this.#flip, tilt: 0, lift: 0, spin: 0, legible: 1 };
      }
      this.#flip += this.#spin * dt;
      if (this.#apex === undefined) {
        this.#vy -= COIN_G * dt;
        this.#lift += this.#vy * dt;
        if (this.#vy <= 0) this.#apex = t;
      }
      const bob = this.#apex === undefined
        ? 0
        : 0.02 * Math.sin((t - this.#apex) * 2 * Math.PI * 0.8);
      this.#shownLift = this.#lift + bob;
      return {
        flip: this.#flip,
        tilt: 0,
        lift: this.#shownLift,
        spin: this.#spin,
        legible: 0,
      };
    }
    const local = t - s.start;
    const bounce = 0.16;
    const wobble = 0.55;
    if (local < s.fall) {
      const u = local / s.fall;
      const flip = s.from + hermite(u, s.v * s.fall, s.to - s.from);
      const lift = Math.max(
        0,
        s.lift + s.vy * local - (COIN_G * local ** 2) / 2,
      );
      const k = 1 - u;
      return {
        flip,
        tilt: 0,
        lift,
        spin: s.v * k * k,
        legible: legibleFor(s.to - flip),
      };
    }
    const after = local - s.fall;
    if (after < bounce) {
      // One low bounce off the table.
      const v = (COIN_G * bounce) / 2;
      const lift = v * after - (COIN_G * after ** 2) / 2;
      const flip = s.to + 10 * Math.sin((after / bounce) * Math.PI);
      return { flip, tilt: 0, lift, spin: 0, legible: 1 };
    }
    const w = after - bounce;
    if (w < wobble) {
      // Settling flat: the rim rolls round and the wobble dies away.
      const env = Math.exp(-w / 0.14);
      const phase = 2 * Math.PI * 5 * w;
      return {
        flip: s.to + 8 * env * Math.sin(phase),
        tilt: 8 * env * Math.cos(phase),
        lift: 0,
        spin: 0,
        legible: 1,
      };
    }
    this.#done = true;
    this.#flip = s.to;
    this.#lift = 0;
    this.#vy = 0;
    this.#spin = 0;
    return { flip: s.to, tilt: 0, lift: 0, spin: 0, legible: 1 };
  }
}
