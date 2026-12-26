// A lean realtime client for load runs: one socket per player, following one
// game. It speaks the same protocol as the app (hello, sub, ping/pong, reauth,
// loc with ack) but keeps nothing beyond what a run measures, so that many
// thousands of them fit in one process. When the socket drops it reconnects
// with a backoff and subscribes again, as the app does.
import { LIMITS, PROTO } from "@jetlag/api/realtime";
import type { LocBatch, LocItem } from "@jetlag/api/realtime";

export interface SocketOptions {
  /** `ws://host/v1/ws` or `wss://host/v1/ws`. */
  url: string;
  game: string;
  /** The current access token, refreshed when needed. */
  token(): Promise<string | null>;
  openSocket(url: string): WebSocket;
  /** `performance.now()` at the moment the frame was handed to us. */
  onLocs(items: readonly LocItem[], arrivedAt: number): void;
  /** Called when the socket has said `subOk` (again, after a loss). */
  onSubscribed?(): void;
}

export interface SocketStats {
  /** Sockets opened, the first one included. */
  opened: number;
  /** Times a socket that had been subscribed went away without being told to. */
  lost: number;
  /** Subscriptions made again after a loss. */
  resumed: number;
  /** Failures to open or to subscribe. */
  connectFailures: number;
  /** Sum of the time between a loss and the next `subOk`, in ms. */
  downMs: number;
  longestDownMs: number;
  /** `err` frames. */
  errorFrames: number;
  drains: number;
  frames: number;
  locFrames: number;
  locItems: number;
  /** Close codes seen, by code. */
  closes: Record<number, number>;
}

export type SendOutcome = "ok" | "error" | "closed" | "timeout";

const HELLO_TIMEOUT_MS = 10_000;
const ACK_TIMEOUT_MS = 10_000;
const BACKOFF_FIRST_MS = 500;
const BACKOFF_MAX_MS = 10_000;

export class LoadSocket {
  readonly stats: SocketStats = {
    opened: 0,
    lost: 0,
    resumed: 0,
    connectFailures: 0,
    downMs: 0,
    longestDownMs: 0,
    errorFrames: 0,
    drains: 0,
    frames: 0,
    locFrames: 0,
    locItems: 0,
    closes: {},
  };
  readonly #o: SocketOptions;
  #ws: WebSocket | undefined;
  #stopped = false;
  #subscribed = false;
  #everSubscribed = false;
  #downSince: number | null = null;
  #attempt = 0;
  #nextId = 1;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #acks = new Map<number, (outcome: SendOutcome) => void>();
  #waiting: ((ok: boolean) => void)[] = [];

  constructor(options: SocketOptions) {
    this.#o = options;
  }

  get subscribed(): boolean {
    return this.#subscribed;
  }

  start(): void {
    this.#connect();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#subscribed = false;
    for (const wake of this.#waiting) wake(false);
    this.#waiting = [];
    try {
      this.#ws?.close(1000, "done");
    } catch {
      // Already closed.
    }
  }

  /** Resolves `true` once subscribed, `false` after `ms` without it. */
  whenSubscribed(ms: number): Promise<boolean> {
    if (this.#subscribed) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#waiting = this.#waiting.filter((w) => w !== wake);
        resolve(false);
      }, ms);
      const wake = (ok: boolean) => {
        clearTimeout(timer);
        resolve(ok);
      };
      this.#waiting.push(wake);
    });
  }

  /** Sends a `loc` frame and waits for its `ack`. */
  sendLoc(batch: LocBatch): Promise<SendOutcome> {
    const ws = this.#ws;
    if (!this.#subscribed || ws === undefined || ws.readyState !== 1) {
      return Promise.resolve("closed");
    }
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#acks.delete(id);
        resolve("timeout");
      }, ACK_TIMEOUT_MS);
      this.#acks.set(id, (outcome) => {
        clearTimeout(timer);
        resolve(outcome);
      });
      try {
        ws.send(JSON.stringify({ t: "loc", id, ...batch }));
      } catch {
        this.#acks.delete(id);
        clearTimeout(timer);
        resolve("closed");
      }
    });
  }

  #connect(): void {
    if (this.#stopped) return;
    let ws: WebSocket;
    try {
      ws = this.#o.openSocket(this.#o.url);
    } catch {
      this.stats.connectFailures++;
      this.#retry();
      return;
    }
    this.#ws = ws;
    this.stats.opened++;
    let welcomed = false;
    const hello = setTimeout(() => {
      if (!welcomed) {
        this.stats.connectFailures++;
        try {
          ws.close(4499, "no welcome");
        } catch {
          // Already closed.
        }
      }
    }, HELLO_TIMEOUT_MS);
    ws.onopen = () => {
      void this.#hello(ws);
    };
    ws.onmessage = (event) => {
      const arrivedAt = performance.now();
      if (typeof event.data !== "string") return;
      this.stats.frames++;
      let frame: { t: string; [key: string]: unknown };
      try {
        frame = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (frame.t) {
        case "locs": {
          const items = frame["items"] as LocItem[];
          this.stats.locFrames++;
          this.stats.locItems += items.length;
          this.#o.onLocs(items, arrivedAt);
          break;
        }
        case "ping":
          ws.send('{"t":"pong"}');
          break;
        case "welcome":
          welcomed = true;
          clearTimeout(hello);
          ws.send(JSON.stringify({
            t: "sub",
            id: this.#nextId++,
            game: this.#o.game,
          }));
          ws.send('{"t":"state","fg":true}');
          break;
        case "subOk":
          this.#onSubscribed();
          break;
        case "reauth":
          void this.#o.token().then((token) => {
            if (token !== null && ws.readyState === 1) {
              ws.send(JSON.stringify({ t: "auth", token }));
            }
          });
          break;
        case "ack":
          this.#settle(frame["id"] as number, "ok");
          break;
        case "err":
          this.stats.errorFrames++;
          if (typeof frame["id"] === "number") {
            this.#settle(frame["id"], "error");
          }
          break;
        case "drain":
          this.stats.drains++;
          break;
      }
    };
    ws.onclose = (event) => {
      clearTimeout(hello);
      this.stats.closes[event.code] = (this.stats.closes[event.code] ?? 0) + 1;
      if (this.#ws !== ws) return;
      for (const [id, settle] of this.#acks) {
        settle("closed");
        this.#acks.delete(id);
      }
      if (this.#subscribed || this.#everSubscribed) {
        if (this.#subscribed) {
          this.stats.lost++;
          this.#downSince = performance.now();
        }
      }
      this.#subscribed = false;
      if (!this.#stopped) this.#retry();
    };
    ws.onerror = () => {
      // `onclose` follows.
    };
  }

  async #hello(ws: WebSocket): Promise<void> {
    let token: string | null = null;
    try {
      token = await this.#o.token();
    } catch {
      // A failed refresh: the socket closes below and the retry asks again.
    }
    if (token === null || ws.readyState !== 1) {
      this.stats.connectFailures++;
      try {
        ws.close(4499, "no token");
      } catch {
        // Already closed.
      }
      return;
    }
    ws.send(JSON.stringify({
      t: "hello",
      id: this.#nextId++,
      proto: PROTO,
      client: "android/0.0.0",
      token,
    }));
  }

  #onSubscribed(): void {
    this.#subscribed = true;
    this.#attempt = 0;
    if (this.#downSince !== null) {
      const down = performance.now() - this.#downSince;
      this.stats.downMs += down;
      this.stats.longestDownMs = Math.max(this.stats.longestDownMs, down);
      this.stats.resumed++;
      this.#downSince = null;
    }
    this.#everSubscribed = true;
    for (const wake of this.#waiting) wake(true);
    this.#waiting = [];
    this.#o.onSubscribed?.();
  }

  #settle(id: number, outcome: SendOutcome): void {
    const settle = this.#acks.get(id);
    if (settle === undefined) return;
    this.#acks.delete(id);
    settle(outcome);
  }

  #retry(): void {
    if (this.#stopped) return;
    const base = Math.min(
      BACKOFF_MAX_MS,
      BACKOFF_FIRST_MS * 2 ** this.#attempt,
    );
    this.#attempt++;
    // Full jitter, so that a deploy does not bring everyone back at once.
    const wait = base / 2 + Math.random() * base / 2;
    this.#timer = setTimeout(() => this.#connect(), wait);
  }
}

/** The frames a batch of fixes may hold at most. */
export const MAX_FIXES = LIMITS.maxFixesPerBatch;
