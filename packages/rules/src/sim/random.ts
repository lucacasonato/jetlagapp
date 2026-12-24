// A small seeded generator for the simulator. Not for game outcomes: those
// come from the game's own `Rng` (01 §8.4). The same seed gives the same
// numbers in every runtime.

/** SplitMix32: 32 bits of state, passes the usual statistical checks. */
export class SimRandom {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  /** A float in [0, 1). */
  next(): number {
    this.#state = (this.#state + ((0x9e37 << 16) | 0x79b9)) >>> 0;
    let z = this.#state;
    z = Math.imul(z ^ (z >>> 16), (0x85eb << 16) | 0xca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), (0xc2b2 << 16) | 0xae35) >>> 0;
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 0x100000000;
  }

  /** An integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  /** An integer in [lo, hi]. */
  range(lo: number, hi: number): number {
    return lo + this.int(hi - lo + 1);
  }

  /** True with probability `p`. */
  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("nothing to pick from");
    return items[this.int(items.length)] as T;
  }

  /** A weighted pick. Entries with weight 0 are never chosen. */
  weighted<T>(items: readonly (readonly [T, number])[]): T {
    let total = 0;
    for (const [, w] of items) total += w;
    let at = this.next() * total;
    for (const [item, w] of items) {
      at -= w;
      if (at < 0 && w > 0) return item;
    }
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i]![1] > 0) return items[i]![0];
    }
    throw new RangeError("no item has weight");
  }

  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j] as T, out[i] as T];
    }
    return out;
  }

  /** A subset of `items` of exactly `n` elements (fewer if there are fewer). */
  sample<T>(items: readonly T[], n: number): T[] {
    return this.shuffle(items).slice(0, n);
  }

  /** A split generator, so a part of the game does not shift the rest. */
  fork(): SimRandom {
    return new SimRandom(Math.floor(this.next() * 0x100000000));
  }
}
