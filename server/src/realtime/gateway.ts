// The realtime gateway (05 §4.4). It owns the sockets: hello and auth,
// subscriptions, heartbeats, drain and location frames. It never decides what
// a viewer may see. Streams come from the actor's per-viewer projections, and
// the stream names a socket may read come from `bindViewer`.
//
// Everything a socket receives about a game is one of:
//   - a stream item read from, or identical to, a `game_stream_events` row of
//     a stream in the socket's `ViewerBinding` (events), or
//   - a `locs` frame that the location fan-out addressed to the socket's view,
//   - an `anns` frame that the annotation service addressed to the seeker
//     side (`publishToGame`).
import {
  type ClientFrame,
  CLOSE,
  type FrameErrorCode,
  LIMITS,
  type LocBatch,
  type LocItem,
  PROTO,
  PROTO_MIN,
  type ServerFrame,
  type StreamCursor,
  type StreamItem,
  type View,
  zClientFrame,
} from "@jetlag/api/realtime";
import type { Clock } from "@jetlag/time";
import type { Cancel, Scheduler } from "../game/scheduler.ts";
import type { Logger } from "../log.ts";
import type { SessionVerifier, VerifiedSession } from "./session.ts";
import type { StreamStore } from "./streams.ts";
import {
  bindViewer,
  type FeedCommit,
  type FeedEntry,
  type GameDirectory,
  type GameFeed,
  type MembershipLookup,
  type ViewerBinding,
} from "./viewers.ts";
import { itemOfProjected } from "./wire.ts";

/** What the gateway needs from a WebSocket. `Deno`'s `WebSocket` fits. */
export interface GatewaySocket {
  send(data: string): void;
  close(code: number, reason?: string): void;
  /** Bytes queued and not yet written. */
  readonly bufferedAmount: number;
}

/** What the transport calls. */
export interface SocketHandle {
  /** A message from the client. Anything but text closes the socket. */
  message(data: unknown): void;
  /** The transport closed. */
  closed(): void;
}

/** The outcome of handing a location batch over. */
export type IngestResult =
  | { ok: true }
  | { ok: false; code: FrameErrorCode };

/**
 * Takes uplink batches (05 §8.2). The gateway checks the frame, the
 * membership and that the member is a player. Everything else is the ingest's.
 * The real one is `LocationService` (`server/src/location/`).
 */
export interface LocationIngest {
  ingest(input: {
    gameId: string;
    userId: string;
    membership: string;
    batch: LocBatch;
  }): Promise<IngestResult>;
}

export interface GatewayOptions {
  clock: Clock;
  scheduler: Scheduler;
  sessions: SessionVerifier;
  games: GameDirectory;
  members: MembershipLookup;
  streams: StreamStore;
  locations?: LocationIngest;
  logger?: Logger;
  /** Reported in `welcome`: the oldest client build still served. */
  minClient?: string;
  /** How long a socket may stay silent before `hello`. */
  helloTimeout?: Temporal.Duration;
  heartbeat?: Temporal.Duration;
  /** How long a foreground probe waits for the `pong` (05 §7.2). */
  ackTimeout?: Temporal.Duration;
  /** `reauth` is sent this long before the token expires. */
  reauthLead?: Temporal.Duration;
}

export interface DrainOptions {
  expectedDowntime?: Temporal.Duration;
  reconnectAfter?: Temporal.Duration;
}

const LOCS_INTERVAL = Temporal.Duration.from({ seconds: 1 });
const LOCS_INTERVAL_LOW = Temporal.Duration.from({ seconds: 15 });
const MISSED_PINGS = 2;

const text = (instant: Temporal.Instant): string =>
  instant.toString({ fractionalSecondDigits: 3 });

interface LocState {
  /** Latest item per subject. */
  pending: Map<string, LocItem>;
  lastSentAt: Temporal.Instant | null;
  cancel: Cancel | null;
}

interface Subscription {
  feed: GameFeed;
  membership: string;
  binding: ViewerBinding;
  /** Last sequence number delivered (or covered by a `catchup`) per stream. */
  sent: Map<string, number>;
  unsubscribe: () => void;
  loc: LocState;
}

export class RealtimeGateway {
  readonly #o: GatewayOptions;
  readonly #conns = new Set<Connection>();
  readonly #byDevice = new Map<string, Set<Connection>>();
  /**
   * The sockets that hold a subscription to a game. The location fan-out reads
   * this instead of visiting every socket. A game with no sockets has no entry.
   */
  readonly #byGame = new Map<string, Set<Connection>>();
  #draining = false;
  /** Encoded `ev` frames, shared by every socket of one game that gets the entry. */
  readonly frames: WeakMap<FeedEntry, string> = new WeakMap();

  constructor(options: GatewayOptions) {
    this.#o = options;
  }

  get options(): GatewayOptions {
    return this.#o;
  }

  get connections(): number {
    return this.#conns.size;
  }

  get draining(): boolean {
    return this.#draining;
  }

  /** Starts the protocol on a socket the transport has accepted. */
  accept(socket: GatewaySocket): SocketHandle {
    const conn = new Connection(this, socket);
    this.#conns.add(conn);
    if (this.#draining) conn.sendDrain(this.#drainFrame);
    return {
      message: (data) => conn.receive(data),
      closed: () => conn.dispose(),
    };
  }

  #drainFrame: ServerFrame = {
    t: "drain",
    expectedDowntime: "PT45S",
    reconnectAfter: "PT2S",
  };

  /**
   * Tells every socket that a deploy is coming (05 §10.4). The sockets stay
   * open and the client reconnects after `reconnectAfter`. Sockets that open
   * later get the same frame.
   */
  drain(options: DrainOptions = {}): void {
    this.#draining = true;
    this.#drainFrame = {
      t: "drain",
      expectedDowntime: (options.expectedDowntime ??
        Temporal.Duration.from({ seconds: 45 })).toString(),
      reconnectAfter: (options.reconnectAfter ??
        Temporal.Duration.from({ seconds: 2 })).toString(),
    };
    for (const conn of this.#conns) conn.sendDrain(this.#drainFrame);
  }

  /** Closes every socket with "going away". */
  shutdown(): void {
    for (const conn of [...this.#conns]) {
      conn.close(CLOSE.goingAway, "shutdown");
    }
  }

  /** The session was revoked (logout, device removed): close its sockets with 4403. */
  revokeSession(sessionId: string): void {
    for (const conn of [...this.#conns]) {
      if (conn.session?.sessionId === sessionId) {
        conn.close(CLOSE.forbidden, "revoked");
      }
    }
  }

  /** All sessions of a user, for account deletion or a password-style reset. */
  revokeUser(userId: string): void {
    for (const conn of [...this.#conns]) {
      if (conn.session?.userId === userId) {
        conn.close(CLOSE.forbidden, "revoked");
      }
    }
  }

  /**
   * Whether the device has the app open (05 §7.2 step 2). `true` only if one of
   * its sockets says it is in the foreground and answers a ping within the ack
   * window. Presence stays on the server: nobody else is told.
   * Plugs into `PushServiceOptions.foreground`.
   */
  foreground(deviceId: string): boolean | Promise<boolean> {
    const live = [...(this.#byDevice.get(deviceId) ?? [])].filter((c) =>
      c.foreground
    );
    if (live.length === 0) return false;
    const timeout = this.#o.ackTimeout ??
      Temporal.Duration.from({ seconds: 2 });
    return Promise.all(live.map((c) => c.probe(timeout))).then((answers) =>
      answers.some(Boolean)
    );
  }

  /**
   * Hands positions to the sockets of the listed views. `byView` is decided by
   * the location fan-out (D6, `locationVisibility`): the gateway adds no rule
   * of its own and sends nothing to a view that is not listed. Frames are
   * latest-wins per subject and at most one per second per game and socket.
   */
  publishLocations(
    gameId: string,
    byView: Partial<Record<View, readonly LocItem[]>>,
  ): void {
    const sockets = this.#byGame.get(gameId);
    if (sockets === undefined) return;
    for (const conn of sockets) conn.queueLocations(gameId, byView);
  }

  /**
   * Drops the positions that wait for their frame. Called when who sees whom
   * changes (a pause, the Move window, a reversed tracker), so a position
   * queued under the old rules is never sent under the new ones.
   */
  clearLocations(gameId: string): void {
    const sockets = this.#byGame.get(gameId);
    if (sockets === undefined) return;
    for (const conn of sockets) conn.clearLocations(gameId);
  }

  /**
   * Sends a frame to the sockets subscribed to a game whose binding, taken
   * from the game's state now, the caller `accept`s (the seekers'
   * annotations). The caller decides who is entitled; others get nothing.
   */
  publishToGame(
    gameId: string,
    accept: (binding: ViewerBinding) => boolean,
    frame: ServerFrame,
  ): void {
    const sockets = this.#byGame.get(gameId);
    if (sockets === undefined) return;
    const text = JSON.stringify(frame);
    for (const conn of sockets) conn.sendGameFrame(gameId, accept, text);
  }

  /** How many sockets hold a subscription to the game. */
  subscribers(gameId: string): number {
    return this.#byGame.get(gameId)?.size ?? 0;
  }

  /** How many games have a subscribed socket. */
  get subscribedGames(): number {
    return this.#byGame.size;
  }

  /**
   * Sends a frame to every socket of one account, whatever game it follows
   * (the per-user channel, 05 §4.4). The caller says which account is
   * entitled to the frame; sockets of other accounts get nothing.
   */
  publishToUser(userId: string, frame: ServerFrame): void {
    let text: string | undefined;
    for (const conn of this.#conns) {
      if (conn.session?.userId !== userId) continue;
      text ??= JSON.stringify(frame);
      conn.sendUserFrame(text);
    }
  }

  /** Called by connections. */
  index(conn: Connection, session: VerifiedSession): void {
    if (session.deviceId === null) return;
    let set = this.#byDevice.get(session.deviceId);
    if (set === undefined) {
      set = new Set();
      this.#byDevice.set(session.deviceId, set);
    }
    set.add(conn);
  }

  /** Called by connections when they hold a subscription to `gameId`. */
  watch(gameId: string, conn: Connection): void {
    let set = this.#byGame.get(gameId);
    if (set === undefined) {
      set = new Set();
      this.#byGame.set(gameId, set);
    }
    set.add(conn);
  }

  /** Called by connections when their subscription to `gameId` is gone. */
  unwatch(gameId: string, conn: Connection): void {
    const set = this.#byGame.get(gameId);
    if (set === undefined) return;
    set.delete(conn);
    if (set.size === 0) this.#byGame.delete(gameId);
  }

  /** Called by connections. */
  remove(conn: Connection): void {
    this.#conns.delete(conn);
    const device = conn.session?.deviceId;
    if (device != null) {
      const set = this.#byDevice.get(device);
      set?.delete(conn);
      if (set?.size === 0) this.#byDevice.delete(device);
    }
  }
}

// -- one socket ---------------------------------------------------------------

export class Connection {
  readonly #gw: RealtimeGateway;
  readonly #o: GatewayOptions;
  readonly #socket: GatewaySocket;
  readonly #subs = new Map<string, Subscription>();
  readonly #pongWaiters = new Set<(ok: boolean) => void>();
  #session: VerifiedSession | null = null;
  #closed = false;
  #fg = false;
  #low = false;
  #missed = 0;
  #inbox: Promise<void> = Promise.resolve();
  /** A drain that began before `hello` finished. */
  #pendingDrain: ServerFrame | undefined;
  #helloTimer: Cancel | undefined;
  #heartbeatTimer: Cancel | undefined;
  #reauthTimer: Cancel | undefined;
  #expiryTimer: Cancel | undefined;

  constructor(gateway: RealtimeGateway, socket: GatewaySocket) {
    this.#gw = gateway;
    this.#o = gateway.options;
    this.#socket = socket;
    const timeout = this.#o.helloTimeout ??
      Temporal.Duration.from(LIMITS.helloTimeout);
    this.#helloTimer = this.#o.scheduler.at(
      this.#o.clock.now().add(timeout),
      () => {
        if (this.#session === null) {
          this.close(CLOSE.unauthenticated, "hello timeout");
        }
      },
    );
  }

  get session(): VerifiedSession | null {
    return this.#session;
  }

  get foreground(): boolean {
    return this.#fg && !this.#closed;
  }

  // -- transport -------------------------------------------------------------

  receive(data: unknown): void {
    if (this.#closed) return;
    if (typeof data !== "string" || data.length > LIMITS.maxFrameBytes) {
      this.close(CLOSE.badFrame, "frame");
      return;
    }
    this.#missed = 0;
    this.#inbox = this.#inbox.then(() => this.#handle(data)).catch(
      (error) => {
        this.#o.logger?.error("ws.error", {
          errorName: error instanceof Error ? error.name : "unknown",
        });
        this.close(CLOSE.internalError, "error");
      },
    );
  }

  /** Closes the socket and drops everything it holds. */
  close(code: number, reason: string): void {
    if (this.#closed) return;
    try {
      this.#socket.close(code, reason);
    } catch {
      // Already closing.
    }
    this.dispose(code);
  }

  /** The transport is gone, or `close` was called. Idempotent. */
  dispose(code?: number): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#helloTimer?.();
    this.#heartbeatTimer?.();
    this.#reauthTimer?.();
    this.#expiryTimer?.();
    for (const [gameId, sub] of this.#subs) {
      this.#endSub(sub);
      this.#gw.unwatch(gameId, this);
    }
    this.#subs.clear();
    for (const waiter of [...this.#pongWaiters]) waiter(false);
    this.#gw.remove(this);
    this.#o.logger?.info("ws.close", {
      ...(code === undefined ? {} : { code }),
      ...(this.#session === null ? {} : { userId: this.#session.userId }),
    });
  }

  // -- sending ---------------------------------------------------------------

  #sendText(data: string): boolean {
    if (this.#closed) return false;
    if (this.#socket.bufferedAmount + data.length > LIMITS.queueBytes) {
      this.close(CLOSE.backpressure, "backpressure");
      return false;
    }
    try {
      this.#socket.send(data);
    } catch {
      this.dispose();
      return false;
    }
    return true;
  }

  #send(frame: ServerFrame): boolean {
    return this.#sendText(JSON.stringify(frame));
  }

  /** A frame for the account, already encoded. Latest-wins data is dropped under backpressure. */
  sendUserFrame(text: string): void {
    if (this.#socket.bufferedAmount > LIMITS.queueBytes / 2) return;
    this.#sendText(text);
  }

  /**
   * A frame about one game for this socket's subscription, if its current
   * binding is accepted. Not latest-wins: backpressure closes the socket and
   * the client lists what it missed.
   */
  sendGameFrame(
    gameId: string,
    accept: (binding: ViewerBinding) => boolean,
    text: string,
  ): void {
    const sub = this.#subs.get(gameId);
    if (sub === undefined || this.#closed) return;
    const binding = bindViewer(sub.feed.game(), sub.membership);
    if (binding === null || !accept(binding)) return;
    this.#sendText(text);
  }

  sendDrain(frame: ServerFrame): void {
    if (this.#session !== null) this.#send(frame);
    else this.#pendingDrain = frame;
  }

  #error(code: FrameErrorCode, id?: number): void {
    this.#send({ t: "err", ...(id === undefined ? {} : { id }), code });
  }

  // -- frames ----------------------------------------------------------------

  async #handle(raw: string): Promise<void> {
    if (this.#closed) return;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      this.close(
        this.#session === null ? CLOSE.unauthenticated : CLOSE.badFrame,
        "frame",
      );
      return;
    }
    const parsed = zClientFrame.safeParse(json);
    if (!parsed.success) {
      this.close(
        this.#session === null ? CLOSE.unauthenticated : CLOSE.badFrame,
        "frame",
      );
      return;
    }
    const frame = parsed.data;
    if (this.#session === null) {
      if (frame.t !== "hello") {
        this.close(CLOSE.unauthenticated, "hello first");
        return;
      }
      await this.#hello(frame);
      return;
    }
    switch (frame.t) {
      case "hello":
        this.close(CLOSE.badFrame, "second hello");
        return;
      case "auth":
        await this.#auth(frame.token);
        return;
      case "sub":
        await this.#subscribe(frame.id, frame.game, frame.from ?? []);
        return;
      case "unsub": {
        const sub = this.#subs.get(frame.game);
        if (sub !== undefined) {
          this.#subs.delete(frame.game);
          this.#gw.unwatch(frame.game, this);
          this.#endSub(sub);
        }
        this.#send({ t: "ack", id: frame.id });
        return;
      }
      case "pong":
        for (const waiter of [...this.#pongWaiters]) waiter(true);
        return;
      case "state":
        this.#fg = frame.fg;
        this.#low = frame.low ?? false;
        return;
      case "loc":
        await this.#location(frame);
        return;
    }
  }

  async #verify(token: string): Promise<VerifiedSession | null> {
    try {
      return await this.#o.sessions.verify(token);
    } catch {
      return null;
    }
  }

  async #hello(
    frame: { id: number; proto: number; client: string; token: string },
  ): Promise<void> {
    if (frame.proto < PROTO_MIN || frame.proto > PROTO) {
      this.close(CLOSE.unsupportedProtocol, "proto");
      return;
    }
    const session = await this.#verify(frame.token);
    if (this.#closed) return;
    if (session === null) {
      this.close(CLOSE.unauthenticated, "token");
      return;
    }
    if (!session.emailVerified) {
      this.close(CLOSE.forbidden, "unverified");
      return;
    }
    this.#session = session;
    this.#helloTimer?.();
    this.#gw.index(this, session);
    this.#o.logger?.info("ws.open", { userId: session.userId });
    this.#send({
      t: "welcome",
      id: frame.id,
      sessionId: session.sessionId,
      serverNow: text(this.#o.clock.now()),
      minClient: this.#o.minClient ?? "0",
      heartbeat: (this.#o.heartbeat ?? Temporal.Duration.from(LIMITS.heartbeat))
        .toString(),
    });
    this.#armHeartbeat();
    this.#armExpiry(session);
    if (this.#pendingDrain !== undefined) this.#send(this.#pendingDrain);
  }

  async #auth(token: string): Promise<void> {
    const current = this.#session!;
    const next = await this.#verify(token);
    if (this.#closed) return;
    if (next === null) {
      this.close(CLOSE.unauthenticated, "token");
      return;
    }
    // A socket belongs to one session. A token for another one is a different client.
    if (
      next.sessionId !== current.sessionId || next.userId !== current.userId
    ) {
      this.close(CLOSE.forbidden, "session");
      return;
    }
    this.#session = next;
    this.#armExpiry(next);
  }

  // -- timers ----------------------------------------------------------------

  #armHeartbeat(): void {
    const interval = this.#o.heartbeat ??
      Temporal.Duration.from(LIMITS.heartbeat);
    this.#heartbeatTimer = this.#o.scheduler.at(
      this.#o.clock.now().add(interval),
      () => {
        if (this.#closed) return;
        if (this.#missed >= MISSED_PINGS) {
          this.close(CLOSE.heartbeat, "heartbeat");
          return;
        }
        this.#missed++;
        this.#send({ t: "ping", serverNow: text(this.#o.clock.now()) });
        this.#armHeartbeat();
      },
    );
  }

  #armExpiry(session: VerifiedSession): void {
    this.#reauthTimer?.();
    this.#expiryTimer?.();
    const lead = this.#o.reauthLead ?? Temporal.Duration.from({ seconds: 60 });
    this.#reauthTimer = this.#o.scheduler.at(
      session.expiresAt.subtract(lead),
      () => {
        this.#send({ t: "reauth" });
      },
    );
    this.#expiryTimer = this.#o.scheduler.at(session.expiresAt, () => {
      this.close(CLOSE.unauthenticated, "expired");
    });
  }

  /** Sends a ping and waits for the `pong`. `false` when it does not come in time. */
  probe(timeout: Temporal.Duration): Promise<boolean> {
    return new Promise((resolve) => {
      const finish = (ok: boolean) => {
        this.#pongWaiters.delete(finish);
        cancel();
        resolve(ok);
      };
      this.#pongWaiters.add(finish);
      const cancel = this.#o.scheduler.at(
        this.#o.clock.now().add(timeout),
        () => finish(false),
      );
      if (!this.#send({ t: "ping", serverNow: text(this.#o.clock.now()) })) {
        finish(false);
      }
    });
  }

  // -- subscriptions ---------------------------------------------------------

  async #subscribe(
    id: number,
    gameId: string,
    from: readonly StreamCursor[],
  ): Promise<void> {
    const userId = this.#session!.userId;
    const feed = await this.#o.games.feed(gameId);
    if (this.#closed) return;
    const membership = this.#o.members.membershipOf(gameId, userId);
    // From here to the end of this method nothing awaits, so no commit can
    // land between reading the heads and registering the listener.
    const binding = feed === undefined
      ? null
      : bindViewer(feed.game(), membership);
    if (feed === undefined || binding === null || membership === undefined) {
      this.#error("auth.forbidden", id);
      return;
    }
    const previous = this.#subs.get(gameId);
    if (previous !== undefined) this.#endSub(previous);

    const sub: Subscription = {
      feed,
      membership,
      binding,
      sent: new Map(),
      unsubscribe: () => {},
      loc: { pending: new Map(), lastSentAt: null, cancel: null },
    };
    const [classStream, userStream] = binding.streams;
    this.#send({
      t: "subOk",
      id,
      game: gameId,
      view: binding.view,
      streams: binding.streams.map((stream) => ({
        stream,
        head: this.#o.streams.head(gameId, stream),
      })),
    });

    // The cursor names the class stream the client was on. If that is another
    // class (a new run changed its side), or it lies before the stream's floor
    // (earlier runs' hider-only events), the stream starts at its floor.
    const floor = this.#o.streams.floor(gameId, classStream);
    const cursorOf = (stream: string) =>
      from.find((c) => c.stream === stream)?.seq;
    const staleClass = cursorOf(classStream) === undefined &&
      from.some((c) => isClassStream(c.stream));
    let classCursor = cursorOf(classStream);
    if (staleClass || (classCursor !== undefined && classCursor < floor)) {
      this.#send({
        t: "rebind",
        game: gameId,
        stream: classStream,
        seq: floor,
        view: binding.view,
      });
      classCursor = floor;
    }
    const userCursor = cursorOf(userStream);
    this.#follow(sub, gameId, classStream, classCursor);
    this.#follow(sub, gameId, userStream, userCursor);

    sub.unsubscribe = feed.subscribe((commit) =>
      this.#onCommit(gameId, sub, commit)
    );
    this.#subs.set(gameId, sub);
    this.#gw.watch(gameId, this);
  }

  /** Starts a stream at `cursor` (replay) or at its head when the client has none. */
  #follow(
    sub: Subscription,
    gameId: string,
    stream: string,
    cursor: number | undefined,
  ): void {
    if (cursor === undefined) {
      sub.sent.set(stream, this.#o.streams.head(gameId, stream));
    } else {
      this.#catchUp(sub, gameId, stream, cursor);
    }
  }

  /** Brings a stream from `cursor` to its head: `evs`, `catchup` or `resync`. */
  #catchUp(
    sub: Subscription,
    gameId: string,
    stream: string,
    cursor: number,
  ): void {
    const head = this.#o.streams.head(gameId, stream);
    sub.sent.set(stream, head);
    if (cursor === head) return;
    if (cursor > head) {
      this.#send({
        t: "resync",
        game: gameId,
        s: stream,
        reason: "cursor_ahead",
      });
      return;
    }
    const behind = head - cursor;
    if (behind <= LIMITS.maxWsCatchup) {
      const items: StreamItem[] = this.#o.streams.after(
        gameId,
        stream,
        cursor,
        LIMITS.maxWsCatchup,
      );
      this.#send({
        t: "evs",
        game: gameId,
        s: stream,
        from: cursor + 1,
        items,
      });
    } else if (behind <= LIMITS.maxHttpCatchup) {
      this.#send({
        t: "catchup",
        game: gameId,
        s: stream,
        from: cursor,
        url: `/v1/games/${encodeURIComponent(gameId)}/streams/${
          encodeURIComponent(stream)
        }?from=${cursor}`,
      });
    } else {
      this.#send({
        t: "resync",
        game: gameId,
        s: stream,
        reason: "too_far_behind",
      });
    }
  }

  #endSub(sub: Subscription): void {
    sub.unsubscribe();
    sub.loc.cancel?.();
    sub.loc.cancel = null;
    sub.loc.pending.clear();
  }

  #onCommit(gameId: string, sub: Subscription, commit: FeedCommit): void {
    if (this.#closed || this.#subs.get(gameId) !== sub) return;
    const binding = bindViewer(sub.feed.game(), sub.membership);
    if (binding === null) {
      this.#subs.delete(gameId);
      this.#gw.unwatch(gameId, this);
      this.#endSub(sub);
      this.#send({ t: "subEnd", game: gameId, reason: "left" });
      return;
    }
    let rebased: string | undefined;
    if (binding.view !== sub.binding.view) {
      // A new run moved this member to the other side.
      sub.sent.delete(sub.binding.streams[0]);
      sub.binding = binding;
      const [classStream] = binding.streams;
      rebased = classStream;
      // A team that becomes the hider team starts at this run's first event,
      // never at earlier runs' hider-only events.
      const floor = this.#o.streams.floor(gameId, classStream);
      this.#send({
        t: "rebind",
        game: gameId,
        stream: classStream,
        seq: floor,
        view: binding.view,
      });
      // Reading the head after the commit already includes this commit's events.
      this.#catchUp(sub, gameId, classStream, floor);
    }
    for (const entry of commit.streams) {
      if (!sub.binding.streams.includes(entry.stream)) continue;
      if (entry.stream === rebased) continue;
      const sent = sub.sent.get(entry.stream) ?? 0;
      if (entry.seq <= sent) continue;
      if (entry.seq === sent + 1) {
        if (this.#sendText(this.#evFrame(gameId, entry))) {
          sub.sent.set(entry.stream, entry.seq);
        }
      } else {
        this.#catchUp(sub, gameId, entry.stream, sent);
      }
    }
  }

  #evFrame(gameId: string, entry: FeedEntry): string {
    let frame = this.#gw.frames.get(entry);
    if (frame === undefined) {
      frame = JSON.stringify({
        t: "ev",
        game: gameId,
        s: entry.stream,
        ...itemOfProjected(entry.stream, entry.seq, entry.event),
      });
      this.#gw.frames.set(entry, frame);
    }
    return frame;
  }

  // -- locations -------------------------------------------------------------

  async #location(frame: Extract<ClientFrame, { t: "loc" }>): Promise<void> {
    const session = this.#session!;
    const ingest = this.#o.locations;
    if (ingest === undefined) {
      this.#error("server.unavailable", frame.id);
      return;
    }
    const feed = await this.#o.games.feed(frame.game);
    if (this.#closed) return;
    const membership = this.#o.members.membershipOf(
      frame.game,
      session.userId,
    );
    const binding = feed === undefined
      ? null
      : bindViewer(feed.game(), membership);
    // Spectators do not share a position.
    if (binding === null || binding.view === "spectator") {
      this.#error("auth.forbidden", frame.id);
      return;
    }
    const { id, t: _t, ...batch } = frame;
    const result = await ingest.ingest({
      gameId: frame.game,
      userId: session.userId,
      membership: binding.membership,
      batch,
    });
    if (this.#closed) return;
    if (!result.ok) this.#error(result.code, id);
    else if (id !== undefined) this.#send({ t: "ack", id });
  }

  clearLocations(gameId: string): void {
    const sub = this.#subs.get(gameId);
    if (sub === undefined) return;
    sub.loc.cancel?.();
    sub.loc.cancel = null;
    sub.loc.pending.clear();
  }

  queueLocations(
    gameId: string,
    byView: Partial<Record<View, readonly LocItem[]>>,
  ): void {
    const sub = this.#subs.get(gameId);
    if (sub === undefined || this.#closed) return;
    const items = byView[sub.binding.view];
    if (items === undefined || items.length === 0) return;
    for (const item of items) {
      const known = sub.loc.pending.get(item.subject);
      if (known === undefined || known.at <= item.at) {
        sub.loc.pending.set(item.subject, item);
      }
    }
    this.#flushLocations(gameId, sub);
  }

  #flushLocations(gameId: string, sub: Subscription): void {
    if (sub.loc.cancel !== null) return;
    const now = this.#o.clock.now();
    const interval = this.#low ? LOCS_INTERVAL_LOW : LOCS_INTERVAL;
    const due = sub.loc.lastSentAt === null
      ? now
      : sub.loc.lastSentAt.add(interval);
    if (Temporal.Instant.compare(now, due) >= 0) {
      this.#sendLocations(gameId, sub);
      return;
    }
    sub.loc.cancel = this.#o.scheduler.at(due, () => {
      sub.loc.cancel = null;
      if (!this.#closed && this.#subs.get(gameId) === sub) {
        this.#sendLocations(gameId, sub);
      }
    });
  }

  #sendLocations(gameId: string, sub: Subscription): void {
    if (sub.loc.pending.size === 0) return;
    const items = [...sub.loc.pending.values()];
    sub.loc.pending.clear();
    // Positions are latest-wins: under backpressure they are dropped, not queued.
    if (this.#socket.bufferedAmount > LIMITS.queueBytes / 2) return;
    sub.loc.lastSentAt = this.#o.clock.now();
    this.#send({ t: "locs", game: gameId, items });
  }
}

const CLASS_STREAMS: ReadonlySet<string> = new Set([
  "hider_team",
  "seeker_side",
  "spectator",
]);

function isClassStream(stream: string): boolean {
  return CLASS_STREAMS.has(stream);
}
