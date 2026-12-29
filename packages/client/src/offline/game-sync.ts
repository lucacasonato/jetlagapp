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
import type { zGameView } from "@jetlag/api";
import type { z } from "zod";
import type {
  AnnotationItem,
  LocItem,
  StreamCursor,
  StreamItem,
  StreamPage,
  View,
} from "@jetlag/api/realtime";
import { isApiProblem } from "../problems.ts";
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
 * given. `playFold` in `rules/` is the real one.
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
   * Folds the whole decoded log, in order, instead of `evolve` step by step.
   * Only needed when an event changes what earlier events count for (a
   * correction that supersedes events). It must give the same state as
   * folding with `evolve` wherever no such event is in the log.
   */
  foldLog?(events: readonly E[]): S;
  /**
   * Whether `event` can only be folded by `foldLog` (it needs the log before
   * it). A batch with such an event is folded again from the start.
   */
  needsLog?(event: E): boolean;
  /**
   * The events an optimistic intent would produce if the server accepted it.
   * Only called for the optimistic class. Without it nothing is overlaid.
   */
  predict?(record: OutboxRecord): readonly E[];
  /**
   * The intent id an item came from, so the outbox can tell its intent was
   * confirmed. Defaults to a string `intentId` field of `data`. The server
   * does not put the intent id on projected items, so against it nothing is
   * confirmed this way: a delivered intent is covered once the `stream` and
   * `streamSeq` of its receipt have been applied.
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
  /** `GET /v1/games/{gameId}/view`: the viewer snapshot a resync loads. */
  loadView: () => Promise<WireGameView>;
}

/** The view without its streams: what the room card shows, kept for offline use. */
/** A `/view` answer as JSON: Instants and Durations are strings. */
export type WireGameView = z.input<typeof zGameView>;
export type GameSummary = Omit<WireGameView, "streams">;

const PAGE = 1000;

interface StoredView {
  view: View;
  summary?: GameSummary;
}

interface ResyncInfo {
  stream: string;
  reason: "cursor_ahead" | "too_far_behind";
}

type Listener = () => void;
type AnnotationListener = (
  run: string,
  items: readonly AnnotationItem[],
) => void;

export class GameSync<S, E> implements GameHandler {
  readonly game: string;
  readonly #o: GameSyncOptions<S, E>;
  readonly #cursors = new Map<string, number>();
  /** Cached events, ordered by (at, stream, seq). */
  #items: { stream: string; item: StreamItem }[] = [];
  #view: View | undefined;
  #summary: GameSummary | undefined;
  #confirmed: S;
  #dirty = false;
  #rendered: { version: number; state: S } | undefined;
  #version = 0;
  #locations = new Map<string, LocItem>();
  readonly #thinner: LocationThinner;
  readonly #heads = new Map<string, number>();
  readonly #listeners = new Set<Listener>();
  readonly #annotationListeners = new Set<AnnotationListener>();
  readonly #subscribedListeners = new Set<Listener>();
  /** Loading of history after `subscribed`. `apply` waits for it. */
  #loading: Promise<void> = Promise.resolve();
  #failure: unknown;
  /** One `/view` request serves the resyncs that ask while it is in flight. */
  #viewLoad: Promise<WireGameView> | undefined;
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
    if (view !== undefined) {
      const stored = view as unknown as StoredView;
      sync.#view = stored.view;
      sync.#summary = stored.summary;
    }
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

  /**
   * The last `/view` this device loaded, without its streams: status, role,
   * runs, the live run and the winner. Undefined until the first resync.
   */
  summary(): GameSummary | undefined {
    return this.#summary;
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

  /**
   * Seekers' annotations that changed (the `anns` frame, 02 §4.6). Not stored
   * here: the annotation store keeps them, for seekers only.
   */
  onAnnotations(listener: AnnotationListener): () => void {
    this.#annotationListeners.add(listener);
    return () => this.#annotationListeners.delete(listener);
  }

  /**
   * The server accepted a subscription: after every connection, so a store
   * that missed frames lists what changed since.
   */
  onSubscribed(listener: Listener): () => void {
    this.#subscribedListeners.add(listener);
    return () => this.#subscribedListeners.delete(listener);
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
    this.#annotationListeners.clear();
    this.#subscribedListeners.clear();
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

  async resync(info: ResyncInfo): Promise<number> {
    await this.#ready();
    const view = await this.#fetchView();
    const seq = await this.#applyView(view, info);
    this.#changed();
    return seq;
  }

  /**
   * Loads `/view` and merges it into the local copy. The app calls it when it
   * suspects a gap the sockets did not report, such as after a long sleep. A
   * stream the snapshot holds more of is extended; one with a hole before the
   * snapshot's first item is replaced. A stream that is ahead of the snapshot
   * (a live event came in meanwhile) is left as it is.
   */
  async refreshFromView(): Promise<GameSummary> {
    await this.#ready();
    const view = await this.#fetchView();
    await this.#applyView(view, undefined);
    this.#changed();
    return this.#summary!;
  }

  async rebind(
    info: { stream: string; seq: number; view: View },
  ): Promise<void> {
    await this.#ready();
    await this.#dropStream(info.stream);
    await this.#setCursor(info.stream, info.seq);
    await this.#setView(info.view);
    // A stream that starts at a floor (a team that hides now) still has the
    // game's public history below it. Only `/view` carries that, so it is
    // taken from there, as the live items follow the floor.
    if (info.seq > 0) {
      const view = await this.#fetchView();
      await this.#applyView(view, {
        stream: info.stream,
        reason: "cursor_ahead",
      });
    }
    this.#changed();
  }

  subscribed(
    info: { view: View; streams: readonly { stream: string; head: number }[] },
  ): void {
    for (const listener of [...this.#subscribedListeners]) listener();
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

  annotations(run: string, items: readonly AnnotationItem[]): void {
    for (const listener of [...this.#annotationListeners]) {
      listener(run, items);
    }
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
    this.#summary = undefined;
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
        try {
          await this.#loadStream(stream, 0);
        } catch (error) {
          if (!isApiProblem(error, "stream.resync_required")) throw error;
          // The viewer may only read from a floor (a hider stream, from the
          // run on): `/view` starts there.
          const view = await this.#fetchView();
          await this.#applyView(view, { stream, reason: "too_far_behind" });
        }
      }
    }
    this.#changed();
  }

  async #ready(): Promise<void> {
    await this.#loading;
    if (this.#failure !== undefined) throw this.#failure;
  }

  #fetchView(): Promise<WireGameView> {
    this.#viewLoad ??= this.#o.loadView().finally(() => {
      this.#viewLoad = undefined;
    });
    return this.#viewLoad;
  }

  /**
   * Folds a `/view` snapshot into the store. With `only`, that stream is
   * brought to the snapshot and the others are left alone; without it every
   * stream is. A snapshot of another viewer class empties the cache first
   * (privacy) and then takes every stream from it. Returns the head of
   * `only`'s stream.
   */
  async #applyView(
    view: WireGameView,
    only: ResyncInfo | undefined,
  ): Promise<number> {
    const { streams, ...summary } = view;
    const classChanged = this.#view !== undefined && this.#view !== view.view;
    if (classChanged) await this.wipe();
    await this.#setView(view.view, summary);
    const all = only === undefined || classChanged;
    for (const stream of streams) {
      if (!all && stream.stream !== only!.stream) continue;
      const cursor = this.#cursors.get(stream.stream);
      const first = stream.items[0];
      const requested = only?.stream === stream.stream;
      const replace = cursor === undefined ||
        (requested && only.reason === "cursor_ahead") ||
        // A hole before the snapshot's first item.
        (first !== undefined && first.seq > cursor + 1) ||
        (first === undefined && cursor < stream.head) ||
        // Ahead of the server: it was restored to an earlier state.
        (requested && cursor > stream.head);
      if (replace) {
        await this.#replaceStream(stream.stream, stream.items, stream.head);
      } else {
        await this.#store(stream.stream, stream.items);
      }
    }
    if (all) {
      // A stream the viewer no longer has: nothing of it is kept.
      const listed = new Set(streams.map((s) => s.stream));
      for (const stream of new Set(this.#cursors.keys())) {
        if (!listed.has(stream)) await this.#dropStream(stream);
      }
    }
    this.#o.connectivity?.setCatchingUp(this.catchingUp());
    return streams.find((s) => s.stream === only?.stream)?.head ?? 0;
  }

  /** Swaps a stream's cached events for `items` and its cursor for `head`, in one commit. */
  async #replaceStream(
    stream: string,
    items: readonly StreamItem[],
    head: number,
  ): Promise<void> {
    const ops: DurableOp[] = [
      {
        op: "delPrefix",
        table: TABLE.event,
        prefix: prefixOf(this.game, stream),
      },
      ...items.map((item): DurableOp => ({
        op: "put",
        table: TABLE.event,
        key: keyOf(this.game, stream, item.seq),
        value: { stream, item: copy(item as unknown as JsonValue) },
      })),
      cursorOp(this.game, stream, head),
    ];
    await this.#o.durable.commit(ops);
    this.#items = this.#items.filter((e) => e.stream !== stream);
    for (const item of items) this.#items.push({ stream, item });
    this.#sort();
    this.#cursors.set(stream, head);
    this.#dirty = true;
    const ids: string[] = [];
    for (const item of items) {
      const id = (this.#o.fold.intentOf ?? defaultIntentOf)(item);
      if (id !== undefined) ids.push(id);
    }
    if (ids.length > 0) await this.#o.outbox.confirm(ids);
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

    // Another call for this stream (a push, a page, a resync) may have stored
    // and folded the same events while this commit was waiting: what it did
    // is not done again, or a run would be in the state twice.
    const folded = this.#cursors.get(stream) ?? 0;
    this.#cursors.set(stream, Math.max(folded, last));
    const todo = fresh.filter((item) => item.seq > folded);
    if (todo.length === 0) return;
    const intentIds: string[] = [];
    let tail = this.#items[this.#items.length - 1];
    let appended = !this.#dirty;
    for (const item of todo) {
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
      const events: E[] = [];
      for (const item of todo) {
        const event = fold.decode(item, stream);
        if (event !== undefined) events.push(event);
      }
      if (events.some((e) => fold.needsLog?.(e) === true)) {
        this.#dirty = true;
      } else {
        for (const event of events) {
          this.#confirmed = fold.evolve(this.#confirmed, event);
        }
        this.#version++;
      }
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

  async #setView(view: View, summary?: GameSummary): Promise<void> {
    if (this.#view === view && summary === undefined) return;
    const kept = this.#view === view ? this.#summary : undefined;
    const next = summary ?? kept;
    await this.#o.durable.commit([{
      op: "put",
      table: TABLE.view,
      key: keyOf(this.game),
      value: copy(
        {
          view,
          ...(next === undefined ? {} : { summary: next }),
        } as unknown as JsonValue,
      ),
    }]);
    this.#view = view;
    this.#summary = next;
  }

  /** Events are folded in the order of their server time, then stream, then seq. */
  #sort(): void {
    this.#items.sort(compareEntries);
  }

  #refold(): void {
    const { fold } = this.#o;
    const events: E[] = [];
    for (const { stream, item } of this.#items) {
      const event = fold.decode(item, stream);
      if (event !== undefined) events.push(event);
    }
    this.#confirmed = fold.foldLog !== undefined
      ? fold.foldLog(events)
      : events.reduce((s, e) => fold.evolve(s, e), fold.initial());
    this.#dirty = false;
    this.#version++;
  }

  /** Optimistic until delivered, and after that until its events arrived. */
  #overlays(record: OutboxRecord): boolean {
    if (record.status === "rejected" || record.confirmed === true) return false;
    if (record.status !== "delivered") return true;
    if (record.streamSeq !== undefined) {
      // The server said where the events landed: covered once applied.
      const applied = record.stream === undefined
        ? this.basedOnSeq()
        : this.#cursors.get(record.stream) ?? 0;
      return applied < record.streamSeq;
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
