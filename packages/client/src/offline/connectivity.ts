// What the client knows about being connected (05 §4.6.8 `syncState()`,
// 03 §9.5). Inputs: the OS network flag, the realtime state, HTTP answers and
// requests that got none, and catch-up progress. Output: one state, and a
// yes/no for "may an online-only intent be tried".
//
// Offline means the OS says so, a request got no answer, or the server has
// been quiet for `OFFLINE_AFTER` (03 §9.5). Quiet means no HTTP answer and no
// live socket.
import type { ConnectionState } from "../realtime.ts";
import {
  type Cancel,
  type LocalClock,
  systemLocalClock,
  systemTimers,
  type Timers,
} from "../runtime.ts";

export const OFFLINE_AFTER = Temporal.Duration.from({ seconds: 30 });

export type SyncState =
  | { kind: "live" }
  | { kind: "catching_up" }
  /** Not live, and not quiet for long enough to call offline. */
  | { kind: "reconnecting"; since: Temporal.Instant }
  | {
    kind: "offline";
    since: Temporal.Instant;
    /** The last time the server was heard from during this run. */
    lastContact?: Temporal.Instant;
  }
  | { kind: "server_unavailable"; expectedBack: Temporal.Instant };

export interface ConnectivityOptions {
  local?: LocalClock;
  timers?: Timers;
  offlineAfter?: Temporal.Duration;
}

export class Connectivity {
  readonly #local: LocalClock;
  readonly #timers: Timers;
  readonly #after: Temporal.Duration;
  readonly #listeners = new Set<(state: SyncState) => void>();

  #network = true;
  #realtime: ConnectionState = { kind: "idle" };
  #catchingUp = false;
  /** A request got no answer, and nothing has been heard since. */
  #noAnswer = false;
  #lastContact: Temporal.Instant | undefined;
  /** When the connection last stopped being good (or the client started). */
  #quietWall: Temporal.Instant;
  #quietMono: Temporal.Duration;
  #timer: Cancel | undefined;
  #state: SyncState;

  constructor(options: ConnectivityOptions = {}) {
    this.#local = options.local ?? systemLocalClock;
    this.#timers = options.timers ?? systemTimers;
    this.#after = options.offlineAfter ?? OFFLINE_AFTER;
    this.#quietWall = this.#local.wall();
    this.#quietMono = this.#local.mono();
    this.#state = this.#derive();
    this.#arm();
  }

  state(): SyncState {
    return this.#state;
  }

  /** The OS network flag. False means nothing should be attempted. */
  networkOn(): boolean {
    return this.#network;
  }

  /** True when an online-only intent may be tried. */
  canReach(): boolean {
    return this.#state.kind !== "offline";
  }

  onChange(listener: (state: SyncState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The OS network flag (`online` and `offline` events). */
  setNetwork(online: boolean): void {
    if (this.#network === online) return;
    this.#network = online;
    // The OS says the network is back; the server has not answered yet.
    if (online) this.#noAnswer = false;
    this.#refresh();
  }

  setRealtime(state: ConnectionState): void {
    this.#realtime = state;
    if (state.kind === "live") this.#heard();
    this.#refresh();
  }

  /** The server answered something (any status). */
  noteContact(): void {
    this.#heard();
    this.#refresh();
  }

  /** A request got no answer: offline until something does. */
  noteNoAnswer(): void {
    this.#noAnswer = true;
    this.#refresh();
  }

  /** Catch-up progress, from the game syncs. */
  setCatchingUp(catchingUp: boolean): void {
    if (this.#catchingUp === catchingUp) return;
    this.#catchingUp = catchingUp;
    this.#refresh();
  }

  stop(): void {
    this.#timer?.();
    this.#timer = undefined;
  }

  #heard(): void {
    this.#noAnswer = false;
    this.#lastContact = this.#local.wall();
    // Quiet is measured from the last time the server was heard from.
    this.#quietWall = this.#lastContact;
    this.#quietMono = this.#local.mono();
  }

  #isGood(): boolean {
    return this.#network && !this.#noAnswer && this.#realtime.kind === "live";
  }

  #quietFor(): Temporal.Duration {
    return this.#local.mono().subtract(this.#quietMono);
  }

  #derive(): SyncState {
    const rt = this.#realtime;
    if (rt.kind === "unavailable") {
      return { kind: "server_unavailable", expectedBack: rt.expectedBack };
    }
    if (this.#isGood()) {
      return this.#catchingUp ? { kind: "catching_up" } : { kind: "live" };
    }
    const offline = !this.#network || this.#noAnswer ||
      Temporal.Duration.compare(this.#quietFor(), this.#after) >= 0;
    if (!offline) return { kind: "reconnecting", since: this.#quietWall };
    return {
      kind: "offline",
      since: this.#quietWall,
      ...(this.#lastContact === undefined
        ? {}
        : { lastContact: this.#lastContact }),
    };
  }

  #refresh(): void {
    const good = this.#isGood();
    const wasGood = this.#state.kind === "live" ||
      this.#state.kind === "catching_up";
    // The quiet period starts when a good connection ends.
    if (wasGood && !good) {
      this.#quietWall = this.#local.wall();
      this.#quietMono = this.#local.mono();
    }
    const next = this.#derive();
    this.#arm(next);
    if (sameState(next, this.#state)) return;
    this.#state = next;
    for (const listener of [...this.#listeners]) listener(next);
  }

  /** Turns `reconnecting` into `offline` once the quiet period is long enough. */
  #arm(state: SyncState = this.#state): void {
    this.#timer?.();
    this.#timer = undefined;
    if (state.kind !== "reconnecting") return;
    const left = this.#after.subtract(this.#quietFor());
    this.#timer = this.#timers.after(left, () => {
      this.#timer = undefined;
      this.#refresh();
    });
  }
}

function sameState(a: SyncState, b: SyncState): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
