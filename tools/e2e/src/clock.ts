// Control of the server's sim clock (`CLOCK=sim`, 05 §2.6.4, §17.4), through
// the dev routes in `server/src/dev.ts`.
import { expectOk, type Fetch } from "./env.ts";

export interface ClockReading {
  driver: "sim" | "system";
  /** Canonical instant string such as `2026-06-01T12:30:00Z`. */
  now: string;
}

export class SimClockClient {
  readonly #base: string;
  readonly #fetch: Fetch;

  constructor(apiUrl: string, fetchFn: Fetch = fetch) {
    this.#base = apiUrl.replace(/\/$/, "");
    this.#fetch = fetchFn;
  }

  async now(): Promise<ClockReading> {
    const response = await expectOk(
      await this.#fetch(`${this.#base}/internal/dev/clock`),
      "read clock",
    );
    return await response.json() as ClockReading;
  }

  /**
   * Moves the clock forward by an ISO duration without calendar units, such
   * as `PT30M`. Resolves once every timer that fell due has run.
   */
  async advance(duration: string): Promise<ClockReading> {
    return await this.#post({ advance: duration });
  }

  async advanceTo(instant: string): Promise<ClockReading> {
    return await this.#post({ to: instant });
  }

  async #post(body: Record<string, string>): Promise<ClockReading> {
    const response = await expectOk(
      await this.#fetch(`${this.#base}/internal/dev/clock`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      "move clock",
    );
    return await response.json() as ClockReading;
  }
}
