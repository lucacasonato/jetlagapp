// The controller of the seekers' map annotations (02 §4.6, §7.4). It keeps
// the server's annotations of the run being played, merges the changes this
// device has queued in the outbox on top (so an offline edit shows at once,
// marked "pending sync"), follows the team channel's `anns` frames, and gives
// the map's elimination its manual constraints. Views get the snapshot and
// callbacks, never this.
//
// Only a seeker of the run has any of it. A hider's, a spectator's and a
// finished game's controller is `off`: it asks the server for nothing, holds
// nothing, and drops what an earlier run left on the device (D6). The server
// refuses anyone else too (SRV-22).
//
// Nothing here retries. The list is read when the screen opens and again each
// time the socket subscribes; a change that did not get through waits in the
// outbox, which has its own backoff.
import type { AnnotationItem } from "@jetlag/api/realtime";
import {
  NetworkError,
  type OutboxEvent,
  type OutboxRecord,
} from "@jetlag/client";
import type { AnnotationInput, AnnotationShape } from "@jetlag/map";
import type { AnnotationCache } from "./annotation-cache.ts";
import {
  ADD,
  annotationIdOf,
  DELETE,
  drawnAnnotations,
  EDIT,
  type ManualConstraint,
  manualConstraintsOf,
  marksOf,
  mergeAnnotations,
  pendingCount,
  type StoredAnnotation,
  toWireShape,
} from "./annotation-model.ts";

/** The socket's side: changes as they come, and each (re)subscription. */
export interface AnnotationFeed {
  onItems(
    listener: (run: string, items: readonly AnnotationItem[]) => void,
  ): () => void;
  onSubscribed(listener: () => void): () => void;
}

/** What the controller reads of the game: the viewer's role, run and records. */
export type AnnotationGameView =
  | { readonly kind: "loading" | "failed" }
  | {
    readonly kind: "ready";
    readonly model: {
      readonly role: "hider" | "seeker" | "spectator";
      readonly run?: { readonly id: string } | undefined;
    };
    readonly ended: boolean;
    readonly records: readonly OutboxRecord[];
  };

export interface AnnotationGame {
  snapshot(): AnnotationGameView;
  onChange(listener: () => void): () => void;
  submit(
    input: { type: string; payload: never },
  ): Promise<OutboxRecord>;
  onOutboxEvent(listener: (event: OutboxEvent) => void): () => void;
  dismiss(requestId: string): Promise<void>;
}

export interface AnnotationControllerOptions {
  gameId: string;
  game: AnnotationGame;
  feed(): AnnotationFeed | undefined;
  list(
    input: { gameId: string; runId: string; after?: number },
  ): Promise<
    { readonly items: readonly WireAnnotation[]; readonly head: number }
  >;
  receipts: {
    on(
      gameId: string,
      listener: (answer: { readonly annotation: WireAnnotation }) => void,
    ): () => void;
  };
  cache: AnnotationCache;
}

/** An annotation as the api and the `anns` frame carry it (the parts used here). */
interface WireAnnotation {
  readonly id: string;
  readonly runId: string;
  /** `null` once deleted. */
  readonly shape: StoredAnnotation["shape"] | null;
  readonly rev: number;
}

/** A request the map screen acts on once: show an annotation, or edit it. */
export interface AnnotationRequest {
  readonly id: string;
  /** Grows with each request, so asking for the same one twice is seen. */
  readonly n: number;
}

export type AnnotationsSnapshot =
  | { readonly kind: "off" }
  | {
    readonly kind: "ready";
    readonly runId: string;
    /** Every annotation, with the device's queued changes on top. */
    readonly annotations: readonly AnnotationInput[];
    /** What the map draws: a switched-off ruled-out area as a plain note. */
    readonly drawn: readonly AnnotationInput[];
    /** Changes not yet confirmed by the server. */
    readonly pending: number;
    readonly constraints: readonly ManualConstraint[];
    readonly selected: string | undefined;
    readonly canUndo: boolean;
    /** The code of a change the server refused. */
    readonly notice: string | undefined;
    readonly focus: AnnotationRequest | undefined;
    readonly edit: AnnotationRequest | undefined;
  };

const OFF: AnnotationsSnapshot = { kind: "off" };
const NO_ANNOTATIONS: readonly AnnotationInput[] = [];

type Listener = () => void;

/** How many changes of one's own can be undone. */
const HISTORY = 20;

const isAnnotationType = (type: string): boolean =>
  type === ADD || type === EDIT || type === DELETE;

export class AnnotationController {
  readonly #o: AnnotationControllerOptions;
  readonly #listeners = new Set<Listener>();
  readonly #stored = new Map<string, StoredAnnotation>();
  /** The `rev` of each deleted annotation, so an older frame cannot bring it back. */
  readonly #dead = new Map<string, number>();
  readonly #off = new Set<string>();
  readonly #undo: (() => Promise<void>)[] = [];
  #snapshot: AnnotationsSnapshot = OFF;
  #unwatch: (() => void)[] = [];
  #detachFeed: (() => void)[] = [];
  #started = false;
  #stopped = false;
  #runId: string | undefined;
  /**
   * How far the server's list has been read: set by a list, never by a frame
   * or a receipt. A frame says what changed, not that nothing before it was
   * missed (the socket was not yet subscribed for the one before it), so the
   * next list must still ask from here.
   */
  #head = 0;
  /** Bumped by anything that changes what the snapshot says. */
  #version = 0;
  #builtKey = "";
  #loading = false;
  #again = false;
  #selected: string | undefined;
  #notice: string | undefined;
  #requests = 0;
  #focus: AnnotationRequest | undefined;
  #edit: AnnotationRequest | undefined;
  #memo: { key: string; annotations: AnnotationInput[] } | undefined;

  constructor(options: AnnotationControllerOptions) {
    this.#o = options;
  }

  snapshot(): AnnotationsSnapshot {
    return this.#snapshot;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    this.#stopped = false;
    const { game, receipts, gameId } = this.#o;
    this.#unwatch.push(
      game.onChange(() => this.#follow()),
      receipts.on(gameId, (receipt) => {
        if (this.#apply([receipt.annotation])) this.#changed();
      }),
      game.onOutboxEvent((event) => {
        if (event.kind !== "rejected") return;
        const record = event.record;
        if (!isAnnotationType(record.type)) return;
        // A change the server refused is gone from the map; say so once.
        this.#notice = record.problem?.code ?? "request.rejected";
        void game.dismiss(record.requestId).catch(() => {});
        this.#changed();
      }),
    );
    this.#follow();
  }

  stop(): void {
    this.#stopped = true;
    for (const stop of this.#unwatch) stop();
    this.#unwatch = [];
    for (const stop of this.#detachFeed) stop();
    this.#detachFeed = [];
    this.#listeners.clear();
  }

  // -- what the person does --------------------------------------------------

  /** Adds an annotation. Resolves to its id, which is known before the server answers. */
  async create(shape: AnnotationShape): Promise<string | undefined> {
    const runId = this.#runId;
    if (runId === undefined) return undefined;
    const id = await this.#add(runId, shape);
    this.#remember(async () => {
      await this.#delete(runId, id);
    });
    return id;
  }

  /** Replaces what an annotation draws. */
  async update(id: string, shape: AnnotationShape): Promise<void> {
    const runId = this.#runId;
    const before = this.#current(id);
    if (runId === undefined || before === undefined) return;
    await this.#edit_(runId, id, shape);
    this.#remember(async () => {
      await this.#edit_(runId, id, before);
    });
  }

  async remove(id: string): Promise<void> {
    const runId = this.#runId;
    const before = this.#current(id);
    if (runId === undefined || before === undefined) return;
    await this.#delete(runId, id);
    // A delete is final on the server: undoing it draws the same again.
    this.#remember(async () => {
      await this.#add(runId, before);
    });
    if (this.#selected === id) this.select(undefined);
  }

  /**
   * Marks a station (a button of the station's details), or clears its mark
   * (`undefined`). A station has one mark: a new one replaces the old.
   */
  async markStation(
    stationId: string,
    mark: Extract<AnnotationShape, { kind: "station" }>["mark"] | undefined,
  ): Promise<void> {
    const existing = marksOf(this.#annotations()).get(stationId);
    if (mark === undefined) {
      if (existing !== undefined) await this.remove(existing.id);
      return;
    }
    if (existing === undefined) {
      await this.create({ kind: "station", stationId, mark, note: null });
      return;
    }
    if (existing.mark === mark) return;
    const before = this.#current(existing.id);
    if (before?.kind !== "station") return;
    await this.update(existing.id, { ...before, mark });
  }

  /** Undoes this device's last change. */
  async undo(): Promise<void> {
    const last = this.#undo.pop();
    if (last === undefined) return;
    await last();
    this.#changed();
  }

  /** Switches the manual constraint of an annotation off or on. */
  toggle(annotationId: string): void {
    const runId = this.#runId;
    if (runId === undefined) return;
    if (this.#off.has(annotationId)) this.#off.delete(annotationId);
    else this.#off.add(annotationId);
    void this.#o.cache.writeOff(runId, [...this.#off]).catch(
      (error: unknown) => console.error(error),
    );
    this.#changed();
  }

  select(id: string | undefined): void {
    if (this.#selected === id) return;
    this.#selected = id;
    this.#changed();
  }

  /** Selects an annotation and asks the map to show it (the list's press). */
  show(id: string): void {
    this.#selected = id;
    this.#focus = { id, n: ++this.#requests };
    this.#changed();
  }

  /** Selects an annotation and asks the map to open its editor. */
  edit(id: string): void {
    this.#selected = id;
    this.#edit = { id, n: ++this.#requests };
    this.#changed();
  }

  dismissNotice(): void {
    if (this.#notice === undefined) return;
    this.#notice = undefined;
    this.#changed();
  }

  // -- internals -------------------------------------------------------------

  #annotations(): readonly AnnotationInput[] {
    const now = this.#snapshot;
    return now.kind === "ready" ? now.annotations : NO_ANNOTATIONS;
  }

  #current(id: string): AnnotationShape | undefined {
    return this.#annotations().find((a) => a.id === id)?.shape;
  }

  #remember(undo: () => Promise<void>): void {
    this.#undo.push(undo);
    if (this.#undo.length > HISTORY) this.#undo.shift();
    this.#changed();
  }

  async #add(runId: string, shape: AnnotationShape): Promise<string> {
    const record = await this.#o.game.submit({
      type: ADD,
      payload: { runId, shape: toWireShape(shape) } as never,
    });
    this.#changed();
    return annotationIdOf(record.requestId);
  }

  async #edit_(
    runId: string,
    annotationId: string,
    shape: AnnotationShape,
  ): Promise<void> {
    await this.#o.game.submit({
      type: EDIT,
      payload: { runId, annotationId, shape: toWireShape(shape) } as never,
    });
    this.#changed();
  }

  async #delete(runId: string, annotationId: string): Promise<void> {
    await this.#o.game.submit({
      type: DELETE,
      payload: { runId, annotationId } as never,
    });
    this.#changed();
  }

  /** The game changed: is this viewer a seeker of a run, and what is queued? */
  #follow(): void {
    if (this.#stopped) return;
    const game = this.#o.game.snapshot();
    // Until the game says who the viewer is, nothing is known and nothing kept
    // is touched.
    if (game.kind !== "ready") return;
    const runId = game.model.role === "seeker" && !game.ended
      ? game.model.run?.id
      : undefined;
    if (!this.#started || runId !== this.#runId) {
      this.#started = true;
      this.#enter(runId);
    }
    if (runId !== undefined) this.#attach();
    this.#build();
  }

  #enter(runId: string | undefined): void {
    this.#runId = runId;
    this.#stored.clear();
    this.#dead.clear();
    this.#off.clear();
    this.#undo.length = 0;
    this.#selected = undefined;
    this.#notice = undefined;
    this.#focus = undefined;
    this.#edit = undefined;
    this.#head = 0;
    this.#version++;
    if (runId === undefined) {
      // Not a seeker of a run: nothing of a run's annotations stays here.
      void this.#o.cache.clear().catch((error: unknown) =>
        console.error(error)
      );
      return;
    }
    void this.#restore(runId);
  }

  /** The copy the device kept, then what the server says now. */
  async #restore(runId: string): Promise<void> {
    try {
      const [saved, off] = await Promise.all([
        this.#o.cache.read(),
        this.#o.cache.readOff(runId),
      ]);
      if (this.#runId !== runId) return;
      for (const id of off) this.#off.add(id);
      if (saved?.runId === runId) {
        for (const item of saved.items) this.#stored.set(item.id, item);
        this.#head = saved.head;
      } else if (saved !== undefined) {
        await this.#o.cache.clear();
      }
      this.#changed();
    } catch (error) {
      console.error(error);
    }
    await this.#fetch();
  }

  /** Follows the socket once the game is open. */
  #attach(): void {
    if (this.#detachFeed.length > 0) return;
    const feed = this.#o.feed();
    if (feed === undefined) return;
    this.#detachFeed.push(
      feed.onItems((run, items) => {
        if (run !== this.#runId) return;
        if (this.#apply(items)) this.#changed();
      }),
      // Frames missed while the socket was down come with the next list.
      feed.onSubscribed(() => void this.#fetch()),
    );
  }

  async #fetch(): Promise<void> {
    const runId = this.#runId;
    if (runId === undefined) return;
    if (this.#loading) {
      this.#again = true;
      return;
    }
    this.#loading = true;
    try {
      const after = this.#head > 0 ? this.#head : undefined;
      const list = await this.#o.list({
        gameId: this.#o.gameId,
        runId,
        ...(after === undefined ? {} : { after }),
      });
      if (this.#runId !== runId) return;
      if (after === undefined) {
        // Without `after` it is the whole live set: what is not in it is
        // gone. Except what a frame brought while this list was on its way:
        // that is newer than the list's `head`, and the list cannot know it.
        const live = new Set(list.items.map((i) => i.id));
        for (const [id, held] of [...this.#stored]) {
          if (!live.has(id) && held.rev <= list.head) this.#stored.delete(id);
        }
      }
      this.#apply(list.items);
      this.#head = Math.max(this.#head, list.head);
      this.#save();
      this.#changed();
    } catch (error) {
      // Offline: the copy on the device is what there is. The next
      // subscription lists again.
      if (!(error instanceof NetworkError)) {
        console.warn(error);
      }
    } finally {
      this.#loading = false;
      if (this.#again) {
        this.#again = false;
        void this.#fetch();
      }
    }
  }

  /** Takes in what the server says; true when something changed. */
  #apply(items: readonly WireAnnotation[]): boolean {
    let changed = false;
    for (const item of items) {
      if (item.runId !== this.#runId) continue;
      const held = this.#stored.get(item.id)?.rev ?? this.#dead.get(item.id);
      if (held !== undefined && held >= item.rev) continue;
      if (item.shape === null) {
        this.#stored.delete(item.id);
        this.#dead.set(item.id, item.rev);
      } else {
        this.#stored.set(item.id, {
          id: item.id,
          shape: item.shape,
          rev: item.rev,
        });
      }
      changed = true;
    }
    if (changed) {
      this.#version++;
      this.#save();
    }
    return changed;
  }

  #save(): void {
    const runId = this.#runId;
    if (runId === undefined) return;
    void this.#o.cache.write({
      runId,
      head: this.#head,
      items: [...this.#stored.values()],
    }).catch((error: unknown) => console.error(error));
  }

  #changed(): void {
    this.#version++;
    this.#build();
  }

  /** Works the snapshot out again when something it says changed. */
  #build(): void {
    const runId = this.#runId;
    const game = this.#o.game.snapshot();
    if (runId === undefined || game.kind !== "ready") {
      if (this.#snapshot.kind !== "off") {
        this.#snapshot = OFF;
        this.#builtKey = "";
        this.#emit();
      }
      return;
    }
    const records = game.records.filter((r) => isAnnotationType(r.type));
    const key = [
      runId,
      this.#version,
      ...records.map((r) => `${r.requestId}:${r.status}`),
    ].join("|");
    if (key === this.#builtKey) return;
    this.#builtKey = key;
    // The merge is worked out only when what it is made of changed: the
    // server's copy, the queue, or the switches (not the selection).
    const mergeKey = [
      runId,
      this.#stored.size,
      [...this.#stored.values()].map((a) => `${a.id}@${a.rev}`).join(","),
      records.map((r) => `${r.requestId}:${r.status}`).join(","),
      [...this.#off].sort().join(","),
    ].join("|");
    if (this.#memo?.key !== mergeKey) {
      this.#memo = {
        key: mergeKey,
        annotations: mergeAnnotations(this.#stored, records, runId),
      };
    }
    const annotations = this.#memo.annotations;
    const selected = annotations.some((a) => a.id === this.#selected)
      ? this.#selected
      : undefined;
    this.#snapshot = {
      kind: "ready",
      runId,
      annotations,
      drawn: drawnAnnotations(annotations, this.#off),
      pending: pendingCount(annotations),
      constraints: manualConstraintsOf(annotations, this.#off),
      selected,
      canUndo: this.#undo.length > 0,
      notice: this.#notice,
      focus: this.#focus,
      edit: this.#edit,
    };
    this.#emit();
  }

  #emit(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}
