// A histogram with log-spaced buckets (about 4% wide), so that a run with
// many samples keeps constant memory and the parts of a sharded run add up.
// Values are milliseconds. A quantile is the upper edge of its bucket.

const LOWEST = 0.1;
const GROWTH = 1.04;
const BUCKETS = Math.ceil(Math.log(10_000_000 / LOWEST) / Math.log(GROWTH));

export class Histogram {
  /** Counts per bucket. Public so that a shard can send them to the parent. */
  readonly counts: number[];
  count = 0;
  max = 0;
  sum = 0;

  constructor(counts?: readonly number[]) {
    this.counts = counts === undefined
      ? new Array<number>(BUCKETS).fill(0)
      : [...counts];
    if (counts !== undefined) {
      this.count = counts.reduce((a, b) => a + b, 0);
    }
  }

  add(ms: number): void {
    const value = Math.max(0, ms);
    const index = value <= LOWEST ? 0 : Math.min(
      BUCKETS - 1,
      Math.ceil(Math.log(value / LOWEST) / Math.log(GROWTH)),
    );
    this.counts[index]!++;
    this.count++;
    this.sum += value;
    if (value > this.max) this.max = value;
  }

  merge(other: Histogram): void {
    for (let i = 0; i < BUCKETS; i++) this.counts[i]! += other.counts[i]!;
    this.count += other.count;
    this.sum += other.sum;
    this.max = Math.max(this.max, other.max);
  }

  /** The value below which a fraction `q` (0 to 1) of the samples fall. */
  quantile(q: number): number {
    if (this.count === 0) return 0;
    const target = Math.max(1, Math.ceil(this.count * q));
    let seen = 0;
    for (let i = 0; i < BUCKETS; i++) {
      seen += this.counts[i]!;
      if (seen >= target) {
        return Math.min(this.max, LOWEST * Math.pow(GROWTH, i));
      }
    }
    return this.max;
  }

  get mean(): number {
    return this.count === 0 ? 0 : this.sum / this.count;
  }

  /** What goes into a report. */
  summary(): Summary {
    return {
      count: this.count,
      p50: round(this.quantile(0.5)),
      p95: round(this.quantile(0.95)),
      p99: round(this.quantile(0.99)),
      max: round(this.max),
      mean: round(this.mean),
    };
  }

  /** The state a shard sends to its parent. */
  toJSON(): { counts: number[]; max: number; sum: number } {
    return { counts: this.counts, max: this.max, sum: this.sum };
  }

  static fromJSON(
    wire: { counts: number[]; max: number; sum: number },
  ): Histogram {
    const h = new Histogram(wire.counts);
    h.max = wire.max;
    h.sum = wire.sum;
    return h;
  }
}

export interface Summary {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

const round = (n: number): number => Math.round(n * 10) / 10;
