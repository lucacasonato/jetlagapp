// One game's local copy (05 §4.6.2, §4.6.5) and the handler the realtime
// client feeds.
//
// What is stored is what this viewer's streams carried and nothing else: the
// projected events by `(stream, seq)` and the cursor of each stream. Another
// viewer class's events are never requested, so there is nothing of them to
// cache. If the class changes, the cache of the game is dropped (privacy).
//
// The confirmed state is a fold of the cached events through the rules'
// `evolve`, the same function the server folds with. The pending overlay is
// the outbox's optimistic intents folded on top of it. It is recomputed from
// the two, never patched, and the client never merges server state into it.
import type {
  LocItem,
  StreamCursor,
  StreamItem,
  StreamPage,
  View,
} from "@jetlag/api/realtime";
import type { GameHandler } from "../realtime.ts";
import type { LocalClock } from "../runtime.ts";
import type { Connectivity } from "./connectivity.ts";
import {
  copy,
  type Durable,
  type DurableOp,
  type JsonValue,
  keyOf,
  prefixOf,
  TABLE,
} from "./durable.ts";
import { LocationThinner, type LowBandwidth } from "./low-bandwidth.ts";
import type { Outbox, OutboxRecord } from "./outbox.ts";

/**
 * How a game's events become state. `evolve` is the rules machine's `evolve`
 * (a `Machine` from `@jetlag/rules` fits). It must not change the state it is
 * given. TODO(CLI-04): the client rules host supplies the real fold.
 */
export interface GameFold<S, E> {
  initial(): S;
  evolve(state: S, event: E): S;
  /**
   * The rules event for a projected item, or `undefined` for an item that is
   * not part of the state (a chat line, a marker).
   */
  decode(item: StreamItem, stream: string): E | undefined;
  /**
   * The events an optimistic intent would produce if the server accepted it.
   * Only called for the optimistic class. Without it nothing is overlaid.
   */
  predict?(record: OutboxRecord): readonly E[];
  /**
   * The intent id an item came from, so the outbox can tell its intent was
   * confirmed. Defaults to a string `intentId` field of `data`.
   * TODO(SRV-13): the server projects `intentId` to the member who sent it.
   */
  intentOf?(item: StreamItem): string | undefined;
}

export interface GameSyncOptions<S, E> {
  game: string;
  durable: Durable;
  outbox: Outbox;
  fold: GameFold<S, E>;
  /** `GET /v1/games/{gameId}/streams/{stream}`. Loads history a viewer has not got. */
  streamPage: (input: {
    gameId: string;
    stream: string;
    from: number;
    limit: number;
  }) => Promise<StreamPage>;
  connectivity?: Connectivity;
  lowBandwidth?: LowBandwidth;
  local?: LocalClock;
  /**
   * The stream's cursor is too old to catch up from. Reload the viewer snapshot
   * and return the stream's seq as of it.
   * TODO(SRV-13): `GET /v1/games/{id}/view`. Until it exists the default
   * loads the stream again from the start, which the server refuses for a
   * stream that is too long.
   */
  resyncFromView?: (
    info: { stream: string; reason: "cursor_ahead" | "too_far_behind" },
  ) => Promise<number>;
}

const PAGE = 1000;

interface StoredView {
  view: View;
}

type Listener = () => void;

export class GameSync<S, E> implements GameHandler {
  readonly game: string;
  readonly #o: GameSyncOptions<S, E>;
  readonly #cursors = new Map<string, number>();
  /** Cached events, ordered by (at, stream, seq). */
  #items: { stream: string; item: StreamItem }[] = [];
  #view: View | undefined;
  #confirmed: S;
  #dirty = false;
  #rendered: { version: number; state: S } | undefined;
  #version = 0;
  #locations = new Map<string, LocItem>();
  readonly #thinner: LocationThinner;
  readonly #heads = new Map<string, number>();
  readonly #listeners = new Set<Listener>();
  /** Loading of history after `subscribed`. `apply` waits for it. */
  #loading: Promise<void> = Promise.resolve();
  #failure: unknown;
  #unwatchOutbox: () => void;

  private constructor(options: GameSyncOptions<S, E>) {
    this.game = options.game;
    this.#o = options;
    this.#thinner = new LocationThinner(options.local);
    this.#confirmed = options.fold.initial();
    this.#unwatchOutbox = options.outbox.onChange(() => this.#changed());
  }

  /** Reads the game's cache from the durable store. */
  static async open<S, E>(
    options: GameSyncOptions<S, E>,
  ): Promise<GameSync<S, E>> {
    const sync = new GameSync(options);
    const { durable, game } = options;
    const cursors = await durable.list(TABLE.cursor, prefixOf(game));
    for (const { value } of cursors) {
      const { stream, seq } = value as unknown as StreamCursor;
      sync.#cursors.set(stream, seq);
    }
    for (const { value } of await durable.list(TABLE.event, prefixOf(game))) {
      const stored = value as unknown as { stream: string; item: StreamItem };
      sync.#items.push(stored);
    }
    sync.#sort();
    const view = await durable.get(TABLE.view, keyOf(game));
    if (view !== undefined) sync.#view = (view as unknown as StoredView).view;
    sync.#refold();
    return sync;
  }

  // -- reading ---------------------------------------------------------------

  /** What to pass as `from` to `RealtimeClient.subscribe`. */
  cursors(): StreamCursor[] {
    return [...this.#cursors].map(([stream, seq]) => ({ stream, seq }));
  }

  /** The viewer class the cache belongs to, once the server has said. */
  view(): View | undefined {
    return this.#view;
  }

  /** The last applied seq across streams, for an intent's `basedOnSeq`. */
  basedOnSeq(): number {
    let max = 0;
    for (const seq of this.#cursors.values()) max = Math.max(max, seq);
    return max;
  }

  /** The state of the cached events and nothing else. */
  confirmed(): S {
    if (this.#dirty) this.#refold();
    return this.#confirmed;
  }

  /** The confirmed state with the optimistic intents of this device on top. */
  rendered(): S {
    const confirmed = this.confirmed();
    if (this.#rendered?.version === this.#version) return this.#rendered.state;
    let state = confirmed;
    const { fold } = this.#o;
    if (fold.predict !== undefined) {
      for (const record of this.overlayRecords()) {
        for (const event of fold.predict(record)) {
          state = fold.evolve(state, event);
        }
      }
    }
    this.#rendered = { version: this.#version, state };
    return state;
  }

  /** Optimistic intents shown on top of the confirmed state. */
  overlayRecords(): OutboxRecord[] {
    return this.#o.outbox.records(this.game).filter((r) =>
      r.class === "optimistic" && this.#overlays(r)
    );
  }

  /**
   * Intents of this game that the server has not confirmed: the "not yet
   * delivered" cards of the queued class and the optimistic ones alike.
   */
  pending(): OutboxRecord[] {
    return this.#o.outbox.pending(this.game);
  }

  /** Cached events, oldest first. */
  items(stream?: string): StreamItem[] {
    return this.#items.filter((e) =>
      stream === undefined || e.stream === stream
    )
      .map((e) => e.item);
  }

  /** Latest position per subject, as the viewer may see it. Not stored. */
  locationItems(): LocItem[] {
    return [...this.#locations.values()];
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** True while any stream is behind the head the server announced. */
  catchingUp(): boolean {
    for (const [stream, head] of this.#heads) {
      if ((this.#cursors.get(stream) ?? 0) < head) return true;
    }
    return false;
  }

  close(): void {
    this.#unwatchOutbox();
    this.#listeners.clear();
  }

  // -- GameHandler -----------------------------------------------------------

  async apply(batch: {
    stream: string;
    items: readonly StreamItem[];
  }): Promise<void> {
    await this.#ready();
    await this.#store(batch.stream, batch.items);
    this.#changed();
  }

  async resync(info: {
    stream: string;
    reason: "cursor_ahead" | "too_far_behind";
  }): Promise<number> {
    await this.#ready();
    if (this.#o.resyncFromView !== undefined) {
      await this.#dropStream(info.stream);
      const seq = await this.#o.resyncFromView(info);
      await this.#setCursor(info.stream, seq);
      this.#changed();
      return seq;
    }
    // TODO(SRV-13): reload `/v1/games/{id}/view` instead.
    await this.#dropStream(info.stream);
    const seq = await this.#loadStream(info.stream, 0);
    this.#changed();
    return seq;
  }

  async rebind(
    info: { stream: string; seq: number; view: View },
  ): Promise<void> {
    await this.#ready();
    await this.#dropStream(info.stream);
    await this.#setCursor(info.stream, info.seq);
    await this.#setView(info.view);
    this.#changed();
  }

  subscribed(
    info: { view: View; streams: readonly { stream: string; head: number }[] },
  ): void {
    this.#heads.clear();
    for (const { stream, head } of info.streams) this.#heads.set(stream, head);
    this.#failure = undefined;
    this.#loading = this.#loading.then(() => this.#subscribed(info)).catch(
      (error: unknown) => {
        // `apply` rethrows it, which reopens the socket and subscribes again.
        this.#failure = error;
      },
    );
  }

  locations(items: readonly LocItem[]): void {
    const policy = this.#o.lowBandwidth?.policy();
    const passed = policy === undefined
      ? items
      : this.#thinner.thin(items, policy.locationWindow);
    if (passed.length === 0) return;
    for (const item of passed) this.#locations.set(item.subject, item);
    this.#changed();
  }

  ended(_reason: "left" | "forbidden"): void {
    // The member may no longer read this game: its cache goes with it.
    void this.wipe();
  }

  /** Drops the whole cache of this game. The outbox is not touched. */
  async wipe(): Promise<void> {
    await this.#o.durable.commit([
      { op: "delPrefix", table: TABLE.event, prefix: prefixOf(this.game) },
      { op: "delPrefix", table: TABLE.cursor, prefix: prefixOf(this.game) },
      { op: "del", table: TABLE.view, key: keyOf(this.game) },
    ]);
    this.#items = [];
    this.#cursors.clear();
    this.#heads.clear();
    this.#locations.clear();
    this.#view = undefined;
    this.#refold();
    this.#changed();
  }

  // -- internals -------------------------------------------------------------

  async #subscribed(
    info: { view: View; streams: readonly { stream: string; head: number }[] },
  ): Promise<void> {
    // Privacy: a cache made for another viewer class goes before anything else.
    if (this.#view !== undefined && this.#view !== info.view) {
      await this.wipe();
    }
    const listed = new Set(info.streams.map((s) => s.stream));
    for (const stream of new Set(this.#cursors.keys())) {
      if (!listed.has(stream)) await this.#dropStream(stream);
    }
    await this.#setView(info.view);
    // A stream this viewer has never read: the server follows it from the
    // head, so the history comes over HTTP.
    for (const { stream, head } of info.streams) {
      if (!this.#cursors.has(stream) && head > 0) {
        await this.#loadStream(stream, 0);
      }
    }
    this.#changed();
  }

  async #ready(): Promise<void> {
    await this.#loading;
    if (this.#failure !== undefined) throw this.#failure;
  }

  /** Pages a stream from `from` to its head into the store. Returns the cursor. */
  async #loadStream(stream: string, from: number): Promise<number> {
    let cursor = from;
    for (;;) {
      const page = await this.#o.streamPage({
        gameId: this.game,
        stream,
        from: cursor,
        limit: PAGE,
      });
      await this.#store(stream, page.items);
      cursor = this.#cursors.get(stream) ?? cursor;
      if (page.nextFrom === null || page.items.length === 0) return cursor;
    }
  }

  /** Persists `items` and the cursor in one commit, then folds them in. */
  async #store(stream: string, items: readonly StreamItem[]): Promise<void> {
    const cursor = this.#cursors.get(stream) ?? 0;
    const fresh = items.filter((i) => i.seq > cursor);
    if (fresh.length === 0) return;
    const last = fresh[fresh.length - 1]!.seq;
    const ops: DurableOp[] = fresh.map((item) => ({
      op: "put",
      table: TABLE.event,
      key: keyOf(this.game, stream, item.seq),
      value: { stream, item: copy(item as unknown as JsonValue) },
    }));
    ops.push(cursorOp(this.game, stream, last));
    await this.#o.durable.commit(ops);

    this.#cursors.set(stream, last);
    const intentIds: string[] = [];
    let tail = this.#items[this.#items.length - 1];
    let appended = !this.#dirty;
    for (const item of fresh) {
      const entry = { stream, item };
      // In order after what is folded already: evolve once, no refold.
      if (appended && tail !== undefined && compareEntries(tail, entry) > 0) {
        appended = false;
      }
      tail = entry;
      this.#items.push(entry);
      const id = (this.#o.fold.intentOf ?? defaultIntentOf)(item);
      if (id !== undefined) intentIds.push(id);
    }
    this.#sort();
    if (appended) {
      const { fold } = this.#o;
      for (const item of fresh) {
        const event = fold.decode(item, stream);
        if (event !== undefined) {
          this.#confirmed = fold.evolve(this.#confirmed, event);
        }
      }
      this.#version++;
    } else this.#dirty = true;
    if (intentIds.length > 0) await this.#o.outbox.confirm(intentIds);
    this.#o.connectivity?.setCatchingUp(this.catchingUp());
  }

  async #dropStream(stream: string): Promise<void> {
    await this.#o.durable.commit([
      {
        op: "delPrefix",
        table: TABLE.event,
        prefix: prefixOf(this.game, stream),
      },
      { op: "del", table: TABLE.cursor, key: keyOf(this.game, stream) },
    ]);
    this.#items = this.#items.filter((e) => e.stream !== stream);
    this.#cursors.delete(stream);
    this.#dirty = true;
  }

  async #setCursor(stream: string, seq: number): Promise<void> {
    await this.#o.durable.commit([cursorOp(this.game, stream, seq)]);
    this.#cursors.set(stream, seq);
  }

  async #setView(view: View): Promise<void> {
    if (this.#view === view) return;
    await this.#o.durable.commit([{
      op: "put",
      table: TABLE.view,
      key: keyOf(this.game),
      value: { view },
    }]);
    this.#view = view;
  }

  /** Events are folded in the order of their server time, then stream, then seq. */
  #sort(): void {
    this.#items.sort(compareEntries);
  }

  #refold(): void {
    const { fold } = this.#o;
    let state = fold.initial();
    for (const { stream, item } of this.#items) {
      const event = fold.decode(item, stream);
      if (event !== undefined) state = fold.evolve(state, event);
    }
    this.#confirmed = state;
    this.#dirty = false;
    this.#version++;
  }

  /** Optimistic until delivered, and after that until its events arrived. */
  #overlays(record: OutboxRecord): boolean {
    if (record.status === "rejected" || record.confirmed === true) return false;
    if (record.status !== "delivered") return true;
    if (record.streamSeq !== undefined) {
      // The server said where the events landed: covered once applied.
      return this.basedOnSeq() < record.streamSeq;
    }
    return false;
  }

  #changed(): void {
    this.#version++;
    for (const listener of [...this.#listeners]) listener();
  }
}

function compareEntries(
  a: { stream: string; item: StreamItem },
  b: { stream: string; item: StreamItem },
): number {
  // Wire instants have a fixed shape, so strings sort as time does.
  return (a.item.at < b.item.at ? -1 : a.item.at > b.item.at ? 1 : 0) ||
    (a.stream < b.stream ? -1 : a.stream > b.stream ? 1 : 0) ||
    a.item.seq - b.item.seq;
}

function cursorOp(game: string, stream: string, seq: number): DurableOp {
  return {
    op: "put",
    table: TABLE.cursor,
    key: keyOf(game, stream),
    value: { stream, seq },
  };
}

function defaultIntentOf(item: StreamItem): string | undefined {
  const data = item.data;
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    const id = (data as { intentId?: unknown }).intentId;
    if (typeof id === "string") return id;
  }
  return undefined;
}
