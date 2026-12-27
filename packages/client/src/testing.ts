// Fakes for the client's unit tests: clocks and timers the test moves, a
// socket the test drives, and a stand-in for the HTTP client.
import type { StreamItem } from "@jetlag/api/realtime";
import type { AuthState } from "./auth.ts";
import type { HttpClient } from "./http.ts";
import type { WireGameView } from "./offline/game-sync.ts";
import type { LocalClock, Random, Timers } from "./runtime.ts";
import { ServerClock } from "./server-clock.ts";
import type { StoredSession } from "./tokens.ts";

export const T0 = Temporal.Instant.from("2026-12-23T10:00:00.000Z");

/** Time moves only through `advance`. Timers run in order as it passes them. */
export class ManualTime implements LocalClock, Timers {
  #wall = T0;
  #mono = Temporal.Duration.from({ seconds: 1 });
  #timers: { at: Temporal.Duration; run: () => void; id: number }[] = [];
  #next = 0;

  /** A user changing the device time: the wall clock moves, the monotonic one does not. */
  setWall(wall: Temporal.Instant): void {
    this.#wall = wall;
  }
  wall(): Temporal.Instant {
    return this.#wall;
  }
  mono(): Temporal.Duration {
    return this.#mono;
  }
  after(delay: Temporal.Duration, run: () => void): () => void {
    const id = this.#next++;
    this.#timers.push({ at: this.#mono.add(delay), run, id });
    return () => {
      this.#timers = this.#timers.filter((t) => t.id !== id);
    };
  }
  get pending(): number {
    return this.#timers.length;
  }
  /** Moves both clocks and runs the timers that fall due, earliest first. */
  advance(d: Temporal.Duration): void {
    const target = this.#mono.add(d);
    for (;;) {
      const due = this.#timers
        .filter((t) => Temporal.Duration.compare(t.at, target) <= 0)
        .sort((a, b) =>
          Temporal.Duration.compare(a.at, b.at) || a.id - b.id
        )[0];
      if (due === undefined) break;
      this.#timers = this.#timers.filter((t) => t !== due);
      this.#wall = this.#wall.add(due.at.subtract(this.#mono));
      this.#mono = due.at;
      due.run();
    }
    this.#wall = this.#wall.add(target.subtract(this.#mono));
    this.#mono = target;
  }
}

/** The wire form of an Instant: always three fractional digits. */
export const iso = (i: Temporal.Instant) =>
  i.toString({ fractionalSecondDigits: 3 });

export const seconds = (n: number) => Temporal.Duration.from({ seconds: n });

/** A fixed random source. `unit` is what `unit()` returns. */
export function fixedRandom(unit: number): Random {
  return {
    unit: () => unit,
    fill: (bytes) => bytes.fill(7),
  };
}

type Handler<E> = ((event: E) => void) | null;

/** A WebSocket the test drives: it sees what was sent and says what the server says. */
export class FakeSocket {
  onopen: Handler<unknown> = null;
  onmessage: Handler<{ data: unknown }> = null;
  onclose: Handler<{ code: number; reason: string }> = null;
  onerror: Handler<unknown> = null;
  sent: Record<string, unknown>[] = [];
  closedWith: { code: number | undefined; reason: string | undefined } | null =
    null;

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
  }

  /** What the client sent of one frame type. */
  frames(t: string): Record<string, unknown>[] {
    return this.sent.filter((f) => f["t"] === t);
  }
  open(): void {
    this.onopen?.({});
  }
  receive(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  /** The connection ends, from the server's side or the network's. */
  end(code: number, reason = ""): void {
    this.onclose?.({ code, reason });
  }
  asWebSocket(): WebSocket {
    return this as unknown as WebSocket;
  }
}

export const welcome = (over: Record<string, unknown> = {}) => ({
  t: "welcome",
  id: 1,
  sessionId: "ses_1",
  serverNow: T0.toString({ fractionalSecondDigits: 3 }),
  minClient: "0",
  heartbeat: "PT20S",
  ...over,
});

export const item = (seq: number, over: Partial<StreamItem> = {}) => ({
  seq,
  at: T0.toString({ fractionalSecondDigits: 3 }),
  type: "GamePaused",
  view: "full" as const,
  data: { n: seq },
  ...over,
});

/** The parts of `HttpClient` the realtime client uses. */
export class FakeHttp {
  readonly serverClock: ServerClock;
  tokens: string[] = ["t1", "t2", "t3", "t4"];
  accessTokenCalls: (string | undefined)[] = [];
  refreshCalls = 0;
  failAccess: unknown = undefined;
  pages: unknown[] = [];
  pageCalls: { gameId: string; stream: string; from: number }[] = [];
  failPage: unknown = undefined;
  readonly #listeners = new Set<(s: AuthState) => void>();
  readonly #tokenListeners = new Set<(token: string) => void>();

  constructor(clock: LocalClock) {
    this.serverClock = new ServerClock(clock);
  }

  auth = {
    accessToken: (rejected?: string): Promise<string | null> => {
      this.accessTokenCalls.push(rejected);
      if (this.failAccess !== undefined) {
        return Promise.reject(this.failAccess);
      }
      if (rejected !== undefined) this.tokens.shift();
      return Promise.resolve(this.tokens[0] ?? null);
    },
    refresh: (stale?: string): Promise<StoredSession> => {
      this.refreshCalls++;
      if (stale === undefined || stale === this.tokens[0]) this.tokens.shift();
      return Promise.resolve({ accessToken: this.tokens[0] } as StoredSession);
    },
    onChange: (listener: (s: AuthState) => void) => {
      this.#listeners.add(listener);
      return () => this.#listeners.delete(listener);
    },
    onTokens: (listener: (token: string) => void) => {
      this.#tokenListeners.add(listener);
      return () => this.#tokenListeners.delete(listener);
    },
  };

  /** Someone else refreshed: the session moves on to the next token. */
  rotate(): void {
    this.tokens.shift();
    for (const l of [...this.#tokenListeners]) l(this.tokens[0]!);
  }

  api = {
    games: {
      streamPage: (input: { gameId: string; stream: string; from: number }) => {
        this.pageCalls.push(input);
        if (this.failPage !== undefined) return Promise.reject(this.failPage);
        return Promise.resolve(this.pages.shift());
      },
    },
  };

  signalAuth(state: AuthState): void {
    for (const l of [...this.#listeners]) l(state);
  }

  asHttp(): HttpClient {
    return this as unknown as HttpClient;
  }
}

/** Lets promise work finish: the client's frame queue and its awaits. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A `/view` answer (wire form) holding `streams`, whose heads are the last item's seq. */
export function gameView(
  streams: Record<string, StreamItem[]>,
  over: Partial<WireGameView> = {},
): WireGameView {
  return {
    gameId: "g1",
    view: "seeker_side",
    membershipId: "mem1",
    asOf: T0.toString({ fractionalSecondDigits: 3 }),
    status: "in_progress",
    role: "seeker",
    runs: [],
    run: null,
    winner: null,
    streams: Object.entries(streams).map(([stream, items]) => ({
      stream,
      head: items.at(-1)?.seq ?? 0,
      items,
    })),
    ...over,
  };
}
