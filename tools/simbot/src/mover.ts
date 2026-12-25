// A bot's walk against the sim clock: it makes the fixes that fall between the
// last turn and `now`.
import type { Rng } from "./rng.ts";
import {
  FIX_INTERVAL_SECONDS,
  type RouteSpec,
  type TimedFix,
  Walker,
} from "./routes.ts";

export class Mover {
  readonly walker: Walker;
  readonly start: Temporal.Instant;
  /** The newest fix made. */
  last: TimedFix | null = null;

  constructor(spec: RouteSpec, rng: Rng, now: Temporal.Instant) {
    this.walker = new Walker(spec, rng);
    // The first fix falls on `now`.
    this.start = now.subtract({ seconds: FIX_INTERVAL_SECONDS });
  }

  /** The fixes made since the last call, up to `now`. */
  until(now: Temporal.Instant): TimedFix[] {
    const out: TimedFix[] = [];
    for (;;) {
      const next = this.start.add({
        seconds: this.walker.elapsedSeconds + FIX_INTERVAL_SECONDS,
      });
      if (Temporal.Instant.compare(next, now) > 0) return out;
      this.last = this.walker.step();
      out.push(this.last);
    }
  }
}
