// A position made up for testing: the tester arms "set location", clicks the
// map, and every screen that asks where this device is gets that point until
// they stop. It sits in front of the browser's geolocation (`LocationSource`),
// so the map's dot, following, distances, the details of a place and the
// radar and thermometer answers all read it.
//
// This file is only built into local and staging (`simulatedLocationOn` in
// `config.ts`, and the dynamic import in `app.ts`); a production build does not
// carry it (`finish-build.ts` checks for `SIMULATED_LOCATION_MARK`).
//
// Nothing here is sent as "simulated": the api's fix has no such field, and the
// page does not upload fixes yet (the shells' session does, natively).
import { SIMULATED_LOCATION_MARK } from "../../build/app-env.ts";
import type { LocationEvent, LocationSource } from "./ask-location.ts";

/** Where the person says they are. */
export interface SimulatedPoint {
  readonly lat: number;
  readonly lon: number;
}

/** Not simulating, waiting for the click, or simulating a position. */
export type SimulationMode = "off" | "armed" | "on";

/** Per tab session: it survives a reload and ends with the tab. */
export const STORAGE_KEY = SIMULATED_LOCATION_MARK;

/** How far off a made-up fix says it is, in metres. */
export const SIMULATED_ACCURACY_M = 5;

/** A real watch reports about once a second; this keeps the fix young. */
export const HEARTBEAT_MS = 5000;

/**
 * How often the server is told. The first one can leave before the page has
 * learned the server's time, and it is the next that is right.
 */
export const UPLINK_MS = 3000;

function readPoint(
  text: string | null | undefined,
): SimulatedPoint | undefined {
  if (text === null || text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null) return undefined;
    const { lat, lon } = value as Record<string, unknown>;
    if (
      typeof lat !== "number" || typeof lon !== "number" ||
      !Number.isFinite(lat) || !Number.isFinite(lon) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180
    ) return undefined;
    return { lat, lon };
  } catch {
    return undefined;
  }
}

type Listener = () => void;

export interface SimulatedLocationOptions {
  /** `sessionStorage`. Without it the position lasts until the page closes. */
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined;
  setInterval?: ((callback: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((id: unknown) => void) | undefined;
}

export class SimulatedLocation {
  readonly #storage: SimulatedLocationOptions["storage"];
  readonly #setInterval: NonNullable<SimulatedLocationOptions["setInterval"]>;
  readonly #clearInterval: NonNullable<
    SimulatedLocationOptions["clearInterval"]
  >;
  readonly #listeners = new Set<Listener>();
  #armed = false;
  #point: SimulatedPoint | undefined;

  constructor(options: SimulatedLocationOptions = {}) {
    this.#storage = options.storage;
    this.#setInterval = options.setInterval ??
      ((callback, ms) => globalThis.setInterval(callback, ms));
    this.#clearInterval = options.clearInterval ??
      ((id) => globalThis.clearInterval(id as number));
    try {
      this.#point = readPoint(this.#storage?.getItem(STORAGE_KEY));
    } catch {
      // Blocked site data: nothing was kept.
    }
  }

  get mode(): SimulationMode {
    return this.#armed ? "armed" : this.#point === undefined ? "off" : "on";
  }

  /** The made-up position, whether or not the next click is armed. */
  get point(): SimulatedPoint | undefined {
    return this.#point;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The next click on the map sets the position. */
  arm(): void {
    if (this.#armed) return;
    this.#armed = true;
    this.#changed();
  }

  /** Leaves the position as it was. */
  cancel(): void {
    if (!this.#armed) return;
    this.#armed = false;
    this.#changed();
  }

  /** The shortcut: arms, or cancels when it is armed already. */
  toggleArm(): void {
    if (this.#armed) this.cancel();
    else this.arm();
  }

  /** The click: this is where the device is now. */
  place(point: SimulatedPoint): void {
    this.#armed = false;
    this.#point = { lat: point.lat, lon: point.lon };
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify(this.#point));
    } catch {
      // The position holds until the page closes.
    }
    this.#changed();
  }

  /** Back to the real position. */
  stop(): void {
    if (!this.#armed && this.#point === undefined) return;
    this.#armed = false;
    this.#point = undefined;
    try {
      this.#storage?.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to undo.
    }
    this.#changed();
  }

  /**
   * Sends the made-up position to the server while one is set, as the game
   * reads positions there too (the end game, the tracker, a hider's anchor).
   * The server keeps it only when it is not in production. It is sent at once
   * and again every `UPLINK_MS`, so it stays young. Best effort: a refused
   * or lost upload is tried again with the next. Returns the way to stop.
   */
  uplink(options: {
    now: () => Temporal.Instant;
    send: (fix: {
      at: Temporal.Instant;
      lat: number;
      lon: number;
      accuracyM: number;
    }) => Promise<unknown>;
  }): () => void {
    let timer: unknown;
    const push = (): void => {
      const point = this.#point;
      if (point === undefined) return;
      void options.send({
        at: options.now(),
        lat: point.lat,
        lon: point.lon,
        accuracyM: SIMULATED_ACCURACY_M,
      }).catch(() => {});
    };
    const sync = (): void => {
      if (this.#point === undefined) {
        if (timer !== undefined) this.#clearInterval(timer);
        timer = undefined;
        return;
      }
      timer ??= this.#setInterval(push, UPLINK_MS);
      push();
    };
    const off = this.onChange(sync);
    sync();
    return () => {
      off();
      if (timer !== undefined) this.#clearInterval(timer);
      timer = undefined;
    };
  }

  /**
   * `real`, until a position is simulated, then that position. `now` is the
   * server's clock: a made-up fix is always taken at this moment, which is
   * what the rules ask of an answer.
   */
  override(
    real: LocationSource | undefined,
    now: () => Temporal.Instant,
  ): LocationSource {
    const fix = (point: SimulatedPoint): LocationEvent => ({
      kind: "fix",
      fix: {
        lat: point.lat,
        lon: point.lon,
        accuracyM: SIMULATED_ACCURACY_M,
        fixAt: now(),
      },
    });
    return {
      watch: (listener) => {
        let stopReal: (() => void) | undefined;
        let timer: unknown;
        let live = true;
        // Never in the call that asked: a screen starts its watch while it
        // works out its state, and an answer inside `watch()` would work it
        // out again, for ever. The device's own source answers later too.
        const deliver = (event: LocationEvent): void =>
          queueMicrotask(() => {
            if (live) listener(event);
          });
        const beat = (): void => {
          const point = this.#point;
          if (point !== undefined) deliver(fix(point));
        };
        const sync = (): void => {
          const point = this.#point;
          if (point === undefined) {
            if (timer !== undefined) {
              this.#clearInterval(timer);
              timer = undefined;
              // Back to the device: it has a position to give right now.
              if (real !== undefined) {
                void real.current().then((event) => {
                  if (this.#point === undefined) deliver(event);
                });
              } else deliver({ kind: "unavailable" });
            }
            return;
          }
          timer ??= this.#setInterval(beat, HEARTBEAT_MS);
          beat();
        };
        if (real === undefined) {
          if (this.#point === undefined) deliver({ kind: "unavailable" });
        } else {
          stopReal = real.watch((event) => {
            // The device goes on reporting while it is overridden.
            if (this.#point === undefined) listener(event);
          });
        }
        const off = this.onChange(sync);
        sync();
        return () => {
          live = false;
          off();
          if (timer !== undefined) this.#clearInterval(timer);
          stopReal?.();
        };
      },
      current: (maxAgeMs) => {
        const point = this.#point;
        if (point !== undefined) return Promise.resolve(fix(point));
        return real === undefined
          ? Promise.resolve<LocationEvent>({ kind: "unavailable" })
          : real.current(maxAgeMs);
      },
    };
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
