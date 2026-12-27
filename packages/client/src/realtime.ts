// The WebSocket client (05 §4.4, §4.6.5).
//
// One socket per client. It says `hello` with an access token, then `sub` for
// every game with the `(stream, seq)` it has applied, and hands events to the
// game's handler in order, once. When the socket drops it comes back with
// jittered backoff and subscribes from the same cursors, so nothing is missed
// and nothing is applied twice.
//
// A cursor moves only after the handler's `apply` has finished, so a handler
// that persists what it applies has the cursor it persisted.
//
// Frames are processed one at a time in the order they arrive. An HTTP
// catch-up therefore finishes before the live events behind it are looked at,
// and those are dropped as duplicates when they are already covered.
import {
  type AnnotationItem,
  CLOSE,
  type LocItem,
  PROTO,
  type StreamCursor,
  type StreamItem,
  type View,
  zServerFrame,
} from "@jetlag/api/realtime";
import { isApiProblem } from "./problems.ts";
import type { AuthState } from "./auth.ts";
import type { HttpClient } from "./http.ts";
import {
  backoffDelay,
  type BackoffOptions,
  type Cancel,
  DEFAULT_BACKOFF,
  type LocalClock,
  type Random,
  systemLocalClock,
  systemRandom,
  systemTimers,
  type Timers,
} from "./runtime.ts";
import type { ServerClock } from "./server-clock.ts";

/** What the app does with a game's events. Implemented by the local store (CLI-02b). */
export interface GameHandler {
  /**
   * Events of one stream. They are in order, follow the cursor without a gap,
   * and none was passed before. The cursor advances when this settles. If it
   * throws, the socket is reopened and the same events come again.
   */
  apply(batch: {
    stream: string;
    items: readonly StreamItem[];
  }): void | Promise<void>;
  /**
   * The cursor of `stream` is useless (05 §4.4). Reload the viewer snapshot
   * (`GET /v1/games/{id}/view`) and return the stream's seq as of that
   * snapshot. The client continues from there.
   */
  resync(info: {
    stream: string;
    reason: "cursor_ahead" | "too_far_behind";
  }): Promise<number>;
  /**
   * The viewer class changed (a new run), or the cursor lies before what this
   * viewer may read. Drop the local copy of `stream`. Events continue after `seq`.
   */
  rebind?(
    info: { stream: string; seq: number; view: View },
  ): void | Promise<void>;
  /** The server accepted the subscription. `view` is what this member sees. */
  subscribed?(
    info: { view: View; streams: readonly { stream: string; head: number }[] },
  ): void;
  /** Latest-wins positions of other members. Not part of any stream. */
  locations?(items: readonly LocItem[]): void;
  /** Seekers' annotations that changed in run `run` (seeker side only). Not part of any stream. */
  annotations?(run: string, items: readonly AnnotationItem[]): void;
  /** The subscription ended without `close()`: the member left, or may not follow this game. */
  ended?(reason: "left" | "forbidden"): void;
}

export interface Subscription {
  readonly game: string;
  /** The position applied so far, per stream. */
  cursors(): StreamCursor[];
  close(): void;
}

export type ConnectionState =
  /** Not started, or stopped. */
  | { kind: "idle" }
  | { kind: "connecting"; attempt: number }
  | { kind: "live" }
  /** Waiting to reconnect after a drop. */
  | { kind: "waiting"; retryAt: Temporal.Instant; attempt: number }
  /** The server announced a deploy (`drain`). */
  | { kind: "unavailable"; expectedBack: Temporal.Instant }
  /** Will not reconnect on its own. */
  | { kind: "ended"; reason: "signed_out" | "forbidden" | "client_too_old" };

export interface RealtimeOptions {
  /** `wss://api.example.com/v1/ws`. Never carries a token. */
  url: string;
  /** `ios/2026.12.3`, at most 64 characters. */
  client: string;
  http: HttpClient;
  /** Defaults to the clock of `http`. */
  serverClock?: ServerClock;
  openSocket?: (url: string) => WebSocket;
  local?: LocalClock;
  timers?: Timers;
  random?: Random;
  backoff?: BackoffOptions;
  /** The socket must say `welcome` this soon after it opens. Default 10 s. */
  handshakeTimeout?: Temporal.Duration;
  /** A socket that stayed up this long resets the backoff. Default 5 s. */
  stableAfter?: Temporal.Duration;
  log?: (event: string, fields?: Record<string, string | number>) => void;
}

const DEFAULT_HANDSHAKE = Temporal.Duration.from({ seconds: 10 });
const DEFAULT_STABLE = Temporal.Duration.from({ seconds: 5 });
/** Silence for two heartbeats plus this much means the connection is dead. */
const HEARTBEAT_GRACE = Temporal.Duration.from({ seconds: 5 });
/** What the client sends when it closes a socket on its own. */
const CLIENT_CLOSE = 4499;

interface Sub {
  game: string;
  handler: GameHandler;
  cursors: Map<string, number>;
  closed: boolean;
}

type Frame = ReturnType<typeof zServerFrame.parse>;

export class RealtimeClient {
  readonly #o: RealtimeOptions;
  readonly #local: LocalClock;
  readonly #timers: Timers;
  readonly #random: Random;
  readonly #clock: ServerClock;
  readonly #subs = new Map<string, Sub>();
  readonly #listeners = new Set<(state: ConnectionState) => void>();

  #state: ConnectionState = { kind: "idle" };
  #started = false;
  /** Bumped for every socket and on stop. Callbacks of an older one do nothing. */
  #gen = 0;
  #ws: WebSocket | undefined;
  #attempts = 0;
  #retry: Cancel | undefined;
  #handshake: Cancel | undefined;
  #silence: Cancel | undefined;
  #silenceAfter: Temporal.Duration | undefined;
  #liveSince: Temporal.Duration | undefined;
  #helloSentAt: Temporal.Duration | undefined;
  #nextId = 1;
  /** `sub` frame ids, to tell which game an `err` belongs to. */
  #subIds = new Map<number, string>();
  #queue: Promise<void> = Promise.resolve();
  #drain: { reconnectAfter: Temporal.Duration } | undefined;
  /** Set by `drain` until the server is back or the announced downtime is over. */
  #unavailable: Temporal.Instant | undefined;
  #usedToken: string | undefined;
  #rejectedToken: string | undefined;
  #fg = true;
  #low = false;
  #unwatchAuth: (() => void) | undefined;
  #unwatchTokens: (() => void) | undefined;

  constructor(options: RealtimeOptions) {
    this.#o = options;
    this.#local = options.local ?? systemLocalClock;
    this.#timers = options.timers ?? systemTimers;
    this.#random = options.random ?? systemRandom;
    this.#clock = options.serverClock ?? options.http.serverClock;
  }

  get state(): ConnectionState {
    return this.#state;
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Connects, and keeps the connection until `stop()`. */
  start(): void {
    if (this.#started) return;
    this.#started = true;
    this.#unwatchAuth = this.#o.http.auth.onChange((auth) =>
      this.#authChanged(auth)
    );
    this.#unwatchTokens = this.#o.http.auth.onTokens((token) =>
      this.#tokensChanged(token)
    );
    this.#connect();
  }

  /** Closes the socket and stays down. Subscriptions and cursors are kept. */
  stop(): void {
    this.#started = false;
    this.#unwatchAuth?.();
    this.#unwatchAuth = undefined;
    this.#unwatchTokens?.();
    this.#unwatchTokens = undefined;
    this.#teardown(1000, "stop");
    this.#unavailable = undefined;
    this.#set({ kind: "idle" });
  }

  /**
   * Follows a game. `from` is what the app has applied (its stored cursors);
   * without it only live events arrive.
   */
  subscribe(
    game: string,
    handler: GameHandler,
    from: readonly StreamCursor[] = [],
  ): Subscription {
    this.#drop(game);
    const sub: Sub = {
      game,
      handler,
      cursors: new Map(from.map((c) => [c.stream, c.seq])),
      closed: false,
    };
    this.#subs.set(game, sub);
    this.#sendSub(sub);
    return {
      game,
      cursors: () => [...sub.cursors].map(([stream, seq]) => ({ stream, seq })),
      close: () => {
        if (this.#subs.get(game) !== sub) return;
        this.#drop(game);
        if (this.#state.kind === "live") {
          this.#send({ t: "unsub", id: this.#nextId++, game });
        }
      },
    };
  }

  /** Foreground reporting decides push against in-app (05 §7). */
  setForeground(foreground: boolean, lowBandwidth = this.#low): void {
    this.#fg = foreground;
    this.#low = lowBandwidth;
    if (this.#state.kind === "live") this.#sendState();
  }

  /**
   * The network changed (Wi-Fi to cellular, back online). Reconnects without
   * waiting; the resume makes that cheap.
   */
  networkChanged(): void {
    if (!this.#started || this.#state.kind === "ended") return;
    if (this.#state.kind === "connecting") return;
    this.#teardown(CLIENT_CLOSE, "network");
    this.#attempts = 0;
    this.#connect();
  }

  // -- connecting ------------------------------------------------------------

  #connect(): void {
    if (!this.#started) return;
    this.#retry?.();
    this.#retry = undefined;
    const gen = ++this.#gen;
    if (!this.#isUnavailable()) {
      this.#set({ kind: "connecting", attempt: this.#attempts });
    }
    void this.#open(gen);
  }

  async #open(gen: number): Promise<void> {
    let token: string | null;
    try {
      token = await this.#o.http.auth.accessToken(this.#rejectedToken);
      this.#rejectedToken = undefined;
    } catch (error) {
      if (gen !== this.#gen) return;
      if (isApiProblem(error, "auth.refresh_invalid")) {
        this.#end("signed_out");
      } else {
        this.#reconnectLater();
      }
      return;
    }
    if (gen !== this.#gen) return;
    if (token === null) {
      this.#end("signed_out");
      return;
    }
    this.#usedToken = token;
    let ws: WebSocket;
    try {
      ws = (this.#o.openSocket ?? ((url) => new WebSocket(url)))(this.#o.url);
    } catch {
      // Refused before it opened (no network, a bad URL).
      this.#reconnectLater();
      return;
    }
    this.#ws = ws;
    this.#nextId = 1;
    this.#subIds.clear();
    this.#queue = Promise.resolve();
    this.#handshake = this.#timers.after(
      this.#o.handshakeTimeout ?? DEFAULT_HANDSHAKE,
      () => this.#lost(gen, CLIENT_CLOSE, "handshake"),
    );
    ws.onopen = () => {
      if (gen !== this.#gen) return;
      this.#helloSentAt = this.#local.mono();
      this.#send({
        t: "hello",
        id: this.#nextId++,
        proto: PROTO,
        client: this.#o.client,
        token,
      });
    };
    ws.onmessage = (event) => {
      if (gen !== this.#gen || typeof event.data !== "string") return;
      this.#receive(gen, event.data);
    };
    ws.onclose = (event) => this.#lost(gen, event.code, event.reason);
    ws.onerror = () => {};
  }

  /** The socket closed, or was given up on. */
  #lost(gen: number, code: number, reason: string): void {
    if (gen !== this.#gen) return;
    this.#o.log?.("ws.lost", { code, reason });
    const uptime = this.#liveSince === undefined
      ? undefined
      : this.#local.mono().subtract(this.#liveSince);
    this.#teardown(CLIENT_CLOSE, "lost");
    if (
      uptime !== undefined &&
      Temporal.Duration.compare(
          uptime,
          this.#o.stableAfter ?? DEFAULT_STABLE,
        ) >=
        0
    ) this.#attempts = 0;
    if (!this.#started) return;
    switch (code) {
      case CLOSE.forbidden:
        this.#end("forbidden");
        return;
      case CLOSE.unsupportedProtocol:
        this.#end("client_too_old");
        return;
      case CLOSE.unauthenticated:
        // The server refused the token: renew it before the next try.
        this.#rejectedToken = this.#usedToken;
        break;
    }
    this.#reconnectLater();
  }

  /** True from a `drain` until the server answers or the announced downtime has passed. */
  #isUnavailable(): boolean {
    if (this.#unavailable === undefined) return false;
    if (Temporal.Instant.compare(this.#local.wall(), this.#unavailable) < 0) {
      return true;
    }
    this.#unavailable = undefined;
    return false;
  }

  #reconnectLater(): void {
    if (!this.#started) return;
    const drain = this.#drain;
    this.#drain = undefined;
    const delay = drain === undefined
      ? backoffDelay(
        this.#o.backoff ?? DEFAULT_BACKOFF,
        this.#attempts,
        this.#random,
      )
      : drain.reconnectAfter.add(
        // A little jitter so that a whole deploy's worth of clients spreads out.
        backoffDelay(
          { base: DEFAULT_BACKOFF.base, cap: DEFAULT_BACKOFF.base },
          0,
          this.#random,
        ),
      );
    this.#attempts++;
    if (!this.#isUnavailable()) {
      this.#set({
        kind: "waiting",
        retryAt: this.#local.wall().add(delay),
        attempt: this.#attempts,
      });
    }
    this.#retry = this.#timers.after(delay, () => this.#connect());
  }

  /** Closes the current socket without reconnecting, and forgets its timers. */
  #teardown(code: number, reason: string): void {
    this.#gen++;
    this.#retry?.();
    this.#retry = undefined;
    this.#handshake?.();
    this.#handshake = undefined;
    this.#silence?.();
    this.#silence = undefined;
    this.#liveSince = undefined;
    const ws = this.#ws;
    this.#ws = undefined;
    if (ws !== undefined) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close(code === CLIENT_CLOSE ? 1000 : code, reason);
      } catch {
        // Already closed.
      }
    }
  }

  #end(reason: "signed_out" | "forbidden" | "client_too_old"): void {
    this.#teardown(1000, reason);
    this.#unavailable = undefined;
    this.#set({ kind: "ended", reason });
  }

  #authChanged(auth: AuthState): void {
    if (!this.#started) return;
    if (auth.kind === "signed_out") {
      if (this.#state.kind !== "ended") this.#end("signed_out");
    } else if (
      this.#state.kind === "ended" && this.#state.reason === "signed_out"
    ) {
      this.#attempts = 0;
      this.#connect();
    }
  }

  /**
   * Someone else refreshed (the outbox after a 401, say). That revokes the
   * token this socket was opened with, so the new one is passed on before
   * the server notices.
   */
  #tokensChanged(token: string): void {
    if (this.#state.kind !== "live" || token === this.#usedToken) return;
    this.#usedToken = token;
    this.#send({ t: "auth", token });
  }

  // -- frames ----------------------------------------------------------------

  #receive(gen: number, text: string): void {
    let frame: Frame;
    try {
      const parsed = zServerFrame.safeParse(JSON.parse(text));
      if (!parsed.success) {
        this.#o.log?.("ws.unknown_frame");
        return;
      }
      frame = parsed.data;
    } catch {
      this.#o.log?.("ws.bad_json");
      return;
    }
    this.#armSilence(gen);
    switch (frame.t) {
      case "welcome":
        this.#welcome(gen, frame);
        return;
      case "ping":
        this.#clock.addPing(
          this.#local.mono(),
          Temporal.Instant.from(frame.serverNow),
        );
        this.#send({ t: "pong" });
        return;
      case "reauth":
        void this.#reauth(gen);
        return;
      case "drain":
        this.#drain = {
          reconnectAfter: Temporal.Duration.from(frame.reconnectAfter),
        };
        this.#unavailable = this.#local.wall().add(
          Temporal.Duration.from(frame.expectedDowntime),
        );
        this.#set({ kind: "unavailable", expectedBack: this.#unavailable });
        return;
    }
    this.#queue = this.#queue.then(() => this.#handle(gen, frame)).catch(
      (error: unknown) => {
        // Not applied means not advanced: reopen and receive it again.
        this.#o.log?.("ws.handler_failed", {
          error: error instanceof Error ? error.name : "unknown",
        });
        this.#lost(gen, CLIENT_CLOSE, "handler");
      },
    );
  }

  #welcome(gen: number, frame: Extract<Frame, { t: "welcome" }>): void {
    this.#handshake?.();
    this.#handshake = undefined;
    if (this.#helloSentAt !== undefined) {
      this.#clock.addExchange(
        this.#helloSentAt,
        this.#local.mono(),
        Temporal.Instant.from(frame.serverNow),
      );
    }
    const heartbeat = Temporal.Duration.from(frame.heartbeat);
    this.#silenceAfter = heartbeat.add(heartbeat).add(HEARTBEAT_GRACE);
    this.#liveSince = this.#local.mono();
    this.#drain = undefined;
    this.#unavailable = undefined;
    this.#set({ kind: "live" });
    this.#armSilence(gen);
    this.#sendState();
    for (const sub of this.#subs.values()) this.#sendSub(sub);
  }

  /** Two missed pings: nothing has arrived for two heartbeats. */
  #armSilence(gen: number): void {
    if (this.#silenceAfter === undefined || this.#state.kind !== "live") return;
    this.#silence?.();
    this.#silence = this.#timers.after(
      this.#silenceAfter,
      () => this.#lost(gen, CLIENT_CLOSE, "silence"),
    );
  }

  async #reauth(gen: number): Promise<void> {
    try {
      // A refresh someone else ran since this socket opened counts: a
      // second rotation would revoke the token they were just handed.
      const session = await this.#o.http.auth.refresh(this.#usedToken);
      if (gen === this.#gen && session.accessToken !== this.#usedToken) {
        this.#usedToken = session.accessToken;
        this.#send({ t: "auth", token: session.accessToken });
      }
    } catch (error) {
      // The session ended, or the network is down. Either way the server
      // closes the socket when the token expires and the reconnect decides.
      this.#o.log?.("ws.reauth_failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }

  async #handle(gen: number, frame: Frame): Promise<void> {
    if (gen !== this.#gen) return;
    switch (frame.t) {
      case "subOk": {
        this.#subIds.delete(frame.id);
        const sub = this.#live(frame.game);
        if (sub === undefined) return;
        // Without a cursor the server follows from the head.
        for (const { stream, head } of frame.streams) {
          if (!sub.cursors.has(stream)) sub.cursors.set(stream, head);
        }
        sub.handler.subscribed?.({ view: frame.view, streams: frame.streams });
        return;
      }
      case "evs": {
        const sub = this.#live(frame.game);
        if (sub !== undefined) await this.#deliver(sub, frame.s, frame.items);
        return;
      }
      case "ev": {
        const sub = this.#live(frame.game);
        if (sub === undefined) return;
        const { t: _t, game: _game, s, ...item } = frame;
        await this.#deliver(sub, s, [item]);
        return;
      }
      case "catchup": {
        const sub = this.#live(frame.game);
        if (sub !== undefined) await this.#catchUp(gen, sub, frame.s);
        return;
      }
      case "resync": {
        const sub = this.#live(frame.game);
        if (sub !== undefined) await this.#resync(sub, frame.s, frame.reason);
        return;
      }
      case "rebind": {
        const sub = this.#live(frame.game);
        if (sub === undefined) return;
        await sub.handler.rebind?.({
          stream: frame.stream,
          seq: frame.seq,
          view: frame.view,
        });
        sub.cursors.set(frame.stream, frame.seq);
        return;
      }
      case "subEnd": {
        const sub = this.#live(frame.game);
        if (sub === undefined) return;
        this.#drop(frame.game);
        sub.handler.ended?.("left");
        return;
      }
      case "locs":
        this.#live(frame.game)?.handler.locations?.(frame.items);
        return;
      case "anns":
        this.#live(frame.game)?.handler.annotations?.(frame.run, frame.items);
        return;
      case "err": {
        const game = frame.id === undefined
          ? undefined
          : this.#subIds.get(frame.id);
        if (frame.id !== undefined) this.#subIds.delete(frame.id);
        const sub = game === undefined ? undefined : this.#live(game);
        if (sub !== undefined && frame.code === "auth.forbidden") {
          this.#drop(sub.game);
          sub.handler.ended?.("forbidden");
        } else {
          this.#o.log?.("ws.err", { code: frame.code });
        }
        return;
      }
      default:
        return;
    }
  }

  #live(game: string): Sub | undefined {
    const sub = this.#subs.get(game);
    return sub === undefined || sub.closed ? undefined : sub;
  }

  /**
   * Passes `items` on. Items at or below the cursor were applied before and
   * are dropped. A gap means the server and the client disagree: ask again
   * from the cursor.
   */
  async #deliver(
    sub: Sub,
    stream: string,
    items: readonly StreamItem[],
  ): Promise<void> {
    let cursor = sub.cursors.get(stream);
    // A stream the server has not told us about yet: follow it from here.
    if (cursor === undefined) cursor = (items[0]?.seq ?? 1) - 1;
    const fresh = items.filter((item) => item.seq > cursor);
    if (fresh.length === 0) return;
    for (const [i, item] of fresh.entries()) {
      if (item.seq !== cursor + 1 + i) {
        this.#o.log?.("ws.gap", { seq: item.seq });
        this.#sendSub(sub);
        return;
      }
    }
    await sub.handler.apply({ stream, items: fresh });
    sub.cursors.set(stream, fresh[fresh.length - 1]!.seq);
  }

  /** Pages through `GET /v1/games/{id}/streams/{stream}` up to its head. */
  async #catchUp(gen: number, sub: Sub, stream: string): Promise<void> {
    for (;;) {
      let page;
      try {
        page = await this.#o.http.api.games.streamPage({
          gameId: sub.game,
          stream,
          from: sub.cursors.get(stream) ?? 0,
          limit: 1000,
        });
      } catch (error) {
        if (isApiProblem(error, "stream.resync_required")) {
          await this.#resync(sub, stream, "too_far_behind");
          return;
        }
        throw error;
      }
      if (gen !== this.#gen || sub.closed) return;
      await this.#deliver(sub, stream, page.items);
      if (page.nextFrom === null || page.items.length === 0) return;
    }
  }

  async #resync(
    sub: Sub,
    stream: string,
    reason: "cursor_ahead" | "too_far_behind",
  ): Promise<void> {
    const seq = await sub.handler.resync({ stream, reason });
    sub.cursors.set(stream, seq);
    if (!sub.closed) this.#sendSub(sub);
  }

  // -- sending ---------------------------------------------------------------

  #sendSub(sub: Sub): void {
    if (this.#state.kind !== "live") return;
    const id = this.#nextId++;
    this.#subIds.set(id, sub.game);
    this.#send({
      t: "sub",
      id,
      game: sub.game,
      from: [...sub.cursors].map(([stream, seq]) => ({ stream, seq })),
    });
  }

  #sendState(): void {
    this.#send({
      t: "state",
      fg: this.#fg,
      ...(this.#low ? { low: true } : {}),
    });
  }

  #send(frame: unknown): void {
    try {
      this.#ws?.send(JSON.stringify(frame));
    } catch {
      // The socket is closing. The close handler takes it from here.
    }
  }

  #drop(game: string): void {
    const sub = this.#subs.get(game);
    if (sub === undefined) return;
    sub.closed = true;
    this.#subs.delete(game);
  }

  #set(state: ConnectionState): void {
    this.#state = state;
    for (const listener of [...this.#listeners]) listener(state);
  }
}
