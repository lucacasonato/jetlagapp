// Counters for the error endpoint limits (05 §9.4). Fixed one-minute windows,
// in memory: the counts only guard against floods, so losing them on a restart
// is fine.
import type { Clock } from "@jetlag/time";

/** Identifies the current window of a clock. */
function windowOf(now: Temporal.Instant): string {
  return now.round({ smallestUnit: "minute", roundingMode: "floor" })
    .toString();
}

/** Counts per key and minute. Old windows are dropped as new ones start. */
export class WindowCounter {
  readonly #clock: Clock;
  #window = "";
  #counts = new Map<string, number>();

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  #roll(): void {
    const window = windowOf(this.#clock.now());
    if (window !== this.#window) {
      this.#window = window;
      this.#counts = new Map();
    }
  }

  /** Counts so far in this minute. */
  peek(key: string): number {
    this.#roll();
    return this.#counts.get(key) ?? 0;
  }

  /** Adds `cost` unless that would pass `limit`. Returns whether it was added. */
  take(key: string, cost: number, limit: number): boolean {
    this.#roll();
    const used = this.#counts.get(key) ?? 0;
    if (used + cost > limit) return false;
    this.#counts.set(key, used + cost);
    return true;
  }

  /** Adds `cost` and returns the new total. */
  add(key: string, cost: number): number {
    this.#roll();
    const total = (this.#counts.get(key) ?? 0) + cost;
    this.#counts.set(key, total);
    return total;
  }

  get size(): number {
    return this.#counts.size;
  }
}

/**
 * The network a client address belongs to: /24 for IPv4 and /48 for IPv6, so
 * one household or one carrier NAT counts as one (05 §9.3).
 */
export function networkOf(address: string): string {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(address);
  if (v4 !== null) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  if (address.includes(":")) {
    const [head = "", ...rest] = address.split("::");
    const groups = head.split(":").filter((g) => g !== "");
    if (rest.length === 0 && groups.length < 3) return "unknown";
    return `${groups.slice(0, 3).join(":")}::/48`;
  }
  return "unknown";
}
