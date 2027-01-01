import {
  NetworkError,
  type OutboxEvent,
  type OutboxRecord,
} from "@jetlag/client";
import type { AnnotationItem } from "@jetlag/api/realtime";
import { expect, test } from "vitest";
import type { AnnotationCache, SavedAnnotations } from "./annotation-cache.ts";
import { ADD, annotationIdOf, DELETE, EDIT } from "./annotation-model.ts";
import {
  AnnotationController,
  type AnnotationFeed,
  type AnnotationGame,
} from "./annotations.ts";

const GAME = "g1";
const RUN = "run_1";

type Wire = AnnotationItem["shape"] & object;
const pin = (lon: number, lat: number, note: string | null = null): Wire => ({
  kind: "pin",
  point: { lat, lon },
  note,
});
const item = (id: string, shape: AnnotationItem["shape"], rev: number) =>
  ({ id, runId: RUN, shape, rev }) as never as AnnotationItem;

class FakeGame implements AnnotationGame {
  records: OutboxRecord[] = [];
  role: "hider" | "seeker" | "spectator" = "seeker";
  runId: string | undefined = RUN;
  ended = false;
  dismissed: string[] = [];
  readonly #listeners = new Set<() => void>();
  readonly #events = new Set<(event: OutboxEvent) => void>();
  #n = 0;

  snapshot() {
    return {
      kind: "ready" as const,
      model: {
        role: this.role,
        run: this.runId === undefined ? undefined : { id: this.runId },
      },
      ended: this.ended,
      records: this.records,
    };
  }
  onChange(listener: () => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  submit(input: { type: string; payload: never }) {
    const n = ++this.#n;
    const record: OutboxRecord = {
      requestId: `0193a000-0000-7000-8000-0000000000${
        String(n).padStart(2, "0")
      }`,
      game: GAME,
      type: input.type,
      payload: input.payload,
      class: "optimistic",
      critical: false,
      cancelable: true,
      order: n,
      createdAt: "2026-12-23T10:00:00.000Z",
      basedOnSeq: 0,
      status: "queued",
      attempts: 0,
    };
    this.records = [...this.records, record];
    this.changed();
    return Promise.resolve(record);
  }
  onOutboxEvent(listener: (event: OutboxEvent) => void) {
    this.#events.add(listener);
    return () => this.#events.delete(listener);
  }
  dismiss(requestId: string) {
    this.dismissed.push(requestId);
    return Promise.resolve();
  }
  changed() {
    for (const listener of [...this.#listeners]) listener();
  }
  settle(requestId: string, status: OutboxRecord["status"]) {
    this.records = this.records.map((r) =>
      r.requestId === requestId ? { ...r, status } : r
    );
    this.changed();
  }
  reject(requestId: string, code: string) {
    const record = {
      ...this.records.find((r) => r.requestId === requestId)!,
      status: "rejected" as const,
      problem: { code, params: {} },
    };
    for (const listener of [...this.#events]) {
      listener({ kind: "rejected", record });
    }
  }
}

class FakeFeed implements AnnotationFeed {
  attached = 0;
  readonly #items = new Set<
    (run: string, items: readonly AnnotationItem[]) => void
  >();
  readonly #subscribed = new Set<() => void>();
  onItems(listener: (run: string, items: readonly AnnotationItem[]) => void) {
    this.attached++;
    this.#items.add(listener);
    return () => this.#items.delete(listener);
  }
  onSubscribed(listener: () => void) {
    this.#subscribed.add(listener);
    return () => this.#subscribed.delete(listener);
  }
  frame(items: AnnotationItem[], run = RUN) {
    for (const listener of [...this.#items]) listener(run, items);
  }
  subscribe() {
    for (const listener of [...this.#subscribed]) listener();
  }
}

class FakeCache implements AnnotationCache {
  saved: SavedAnnotations | undefined;
  off: string[] = [];
  cleared = 0;
  read() {
    return Promise.resolve(this.saved);
  }
  write(saved: SavedAnnotations) {
    this.saved = saved;
    return Promise.resolve();
  }
  clear() {
    this.cleared++;
    this.saved = undefined;
    return Promise.resolve();
  }
  readOff() {
    return Promise.resolve(this.off);
  }
  writeOff(_run: string, ids: readonly string[]) {
    this.off = [...ids];
    return Promise.resolve();
  }
}

interface Calls {
  lists: { gameId: string; runId: string; after?: number }[];
}

function setup(
  options: {
    game?: FakeGame;
    cache?: FakeCache;
    list?: () => Promise<{
      items: { id: string; runId: string; shape: Wire | null; rev: number }[];
      head: number;
    }>;
  } = {},
) {
  const game = options.game ?? new FakeGame();
  const feed = new FakeFeed();
  const cache = options.cache ?? new FakeCache();
  const calls: Calls = { lists: [] };
  const answers = new Set<
    (
      answer: {
        annotation: {
          id: string;
          runId: string;
          shape: Wire | null;
          rev: number;
        };
      },
    ) => void
  >();
  const controller = new AnnotationController({
    gameId: GAME,
    game,
    feed: () => feed,
    list: (input) => {
      calls.lists.push(input);
      return (options.list ??
        (() => Promise.resolve({ items: [], head: 0 })))();
    },
    receipts: {
      on: (_game, listener) => {
        answers.add(listener);
        return () => answers.delete(listener);
      },
    },
    cache,
  });
  controller.start();
  return {
    controller,
    game,
    feed,
    cache,
    calls,
    answer: (annotation: {
      id: string;
      runId: string;
      shape: Wire | null;
      rev: number;
    }) => {
      for (const listener of [...answers]) listener({ annotation });
    },
  };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const ready = (c: AnnotationController) => {
  const snapshot = c.snapshot();
  if (snapshot.kind !== "ready") throw new Error("not ready");
  return snapshot;
};

test("a seeker lists the run's annotations and follows the team channel", async () => {
  const { controller, feed, calls } = setup({
    list: () =>
      Promise.resolve({
        items: [{ id: "ann_a", runId: RUN, shape: pin(7.4, 43.7), rev: 1 }],
        head: 1,
      }),
  });
  await settled();
  expect(calls.lists).toEqual([{ gameId: GAME, runId: RUN }]);
  expect(ready(controller).annotations.map((a) => a.id)).toEqual(["ann_a"]);
  expect(feed.attached).toBe(1);

  // Another seeker draws one: it arrives on the channel.
  feed.frame([item("ann_b", pin(7.5, 43.8, "from a teammate"), 2)]);
  expect(ready(controller).annotations.map((a) => a.id)).toEqual([
    "ann_a",
    "ann_b",
  ]);
  // An older frame changes nothing; a delete removes it for good.
  feed.frame([item("ann_b", pin(0, 0), 1)]);
  expect(ready(controller).annotations[1]!.shape).toMatchObject({
    note: "from a teammate",
  });
  feed.frame([item("ann_b", null, 3)]);
  feed.frame([item("ann_b", pin(7.5, 43.8), 2)]);
  expect(ready(controller).annotations.map((a) => a.id)).toEqual(["ann_a"]);
});

test("a hider has none: nothing is asked, nothing is followed, what was kept is dropped", async () => {
  const game = new FakeGame();
  game.role = "hider";
  const cache = new FakeCache();
  cache.saved = { runId: RUN, head: 4, items: [] };
  const { controller, feed, calls } = setup({ game, cache });
  await settled();
  expect(controller.snapshot()).toEqual({ kind: "off" });
  expect(calls.lists).toEqual([]);
  expect(feed.attached).toBe(0);
  expect(cache.saved).toBeUndefined();
  // Even if a frame were delivered, there is nowhere for it to go.
  feed.frame([item("ann_x", pin(1, 1), 9)]);
  expect(controller.snapshot()).toEqual({ kind: "off" });
});

test("a spectator and a finished game have none either", async () => {
  const spectator = new FakeGame();
  spectator.role = "spectator";
  const a = setup({ game: spectator });
  await settled();
  expect(a.controller.snapshot()).toEqual({ kind: "off" });
  expect(a.calls.lists).toEqual([]);

  const over = new FakeGame();
  over.ended = true;
  const b = setup({ game: over });
  await settled();
  expect(b.controller.snapshot()).toEqual({ kind: "off" });
  expect(b.calls.lists).toEqual([]);
});

test("a seeker who becomes the hider of the next run loses them", async () => {
  const game = new FakeGame();
  const { controller, cache } = setup({
    game,
    list: () =>
      Promise.resolve({
        items: [{ id: "ann_a", runId: RUN, shape: pin(7.4, 43.7), rev: 1 }],
        head: 1,
      }),
  });
  await settled();
  expect(ready(controller).annotations).toHaveLength(1);
  expect(cache.saved?.items).toHaveLength(1);
  game.role = "hider";
  game.runId = "run_2";
  game.changed();
  await settled();
  expect(controller.snapshot()).toEqual({ kind: "off" });
  expect(cache.saved).toBeUndefined();
});

test("each new subscription lists what changed since the last head", async () => {
  const { controller, feed, calls } = setup({
    list: () =>
      Promise.resolve({
        items: [{ id: "ann_a", runId: RUN, shape: pin(7.4, 43.7), rev: 3 }],
        head: 3,
      }),
  });
  await settled();
  feed.subscribe();
  await settled();
  expect(calls.lists).toEqual([
    { gameId: GAME, runId: RUN },
    { gameId: GAME, runId: RUN, after: 3 },
  ]);
  expect(ready(controller).annotations).toHaveLength(1);
});

test("a frame that arrives while the first list is on its way is not wiped by it", async () => {
  let answer: (list: { items: []; head: number }) => void = () => {};
  const { controller, feed } = setup({
    list: () => new Promise((resolve) => (answer = resolve)),
  });
  await settled();
  // The server listed before these were written; the socket has them.
  feed.frame([item("ann_a", pin(7.4, 43.7), 1)]);
  feed.frame([item("ann_b", pin(7.5, 43.8), 2)]);
  answer({ items: [], head: 0 });
  await settled();
  expect(ready(controller).annotations.map((a) => a.id)).toEqual([
    "ann_a",
    "ann_b",
  ]);
});

test("a frame does not move the head: the next list still asks for what came before it", async () => {
  // Written before the socket subscribed (its frame was missed) and after.
  const lists = [
    { items: [], head: 0 },
    {
      items: [
        { id: "ann_a", runId: RUN, shape: pin(7.4, 43.7), rev: 4 },
        { id: "ann_b", runId: RUN, shape: pin(7.5, 43.8), rev: 5 },
      ],
      head: 5,
    },
  ];
  const { controller, feed, calls } = setup({
    list: () => Promise.resolve(lists.shift()!),
  });
  await settled();
  feed.frame([item("ann_b", pin(7.5, 43.8), 5)]);
  feed.subscribe();
  await settled();
  expect(calls.lists).toEqual([
    { gameId: GAME, runId: RUN },
    { gameId: GAME, runId: RUN },
  ]);
  expect(ready(controller).annotations.map((a) => a.id).sort()).toEqual([
    "ann_a",
    "ann_b",
  ]);
});

test("offline: an annotation shows at once as pending, merges when the server answers, and is never retried here", async () => {
  const { controller, game, calls, answer } = setup({
    list: () => Promise.reject(new NetworkError(new Error("offline"))),
  });
  await settled();
  const id = await controller.create({
    kind: "pin",
    point: [7.4, 43.7],
    note: "made offline",
  });
  expect(id).toBeDefined();
  const record = game.records[0]!;
  expect(record.type).toBe(ADD);
  expect(id).toBe(annotationIdOf(record.requestId));
  expect(record.payload).toMatchObject({
    runId: RUN,
    shape: { kind: "pin", point: { lat: 43.7, lon: 7.4 } },
  });
  const pending = ready(controller);
  expect(pending.pending).toBe(1);
  expect(pending.annotations[0]).toMatchObject({ id, pending: true });

  // The connection is back: the outbox delivers, the server answers.
  game.settle(record.requestId, "delivered");
  answer({
    id: id!,
    runId: RUN,
    shape: pin(7.4, 43.7, "made offline"),
    rev: 5,
  });
  const merged = ready(controller);
  expect(merged.pending).toBe(0);
  expect(merged.annotations).toHaveLength(1);
  expect(merged.annotations[0]!.pending).toBeUndefined();
  // One list at the start. Nothing here asked again by itself.
  expect(calls.lists).toHaveLength(1);
});

test("what the device kept shows when the list cannot be read", async () => {
  const cache = new FakeCache();
  cache.saved = {
    runId: RUN,
    head: 2,
    items: [{ id: "ann_k", shape: pin(7.4, 43.7, "kept"), rev: 2 }],
  };
  const { controller, calls } = setup({
    cache,
    list: () => Promise.reject(new NetworkError(new Error("offline"))),
  });
  await settled();
  expect(ready(controller).annotations.map((a) => a.id)).toEqual(["ann_k"]);
  // It asks for the changes after what it holds.
  expect(calls.lists).toEqual([{ gameId: GAME, runId: RUN, after: 2 }]);
});

test("eliminate areas and station marks are manual constraints that can be switched off", async () => {
  const { controller, cache } = setup();
  await settled();
  await controller.create({
    kind: "area",
    purpose: "eliminate",
    ring: [[7.41, 43.73], [7.42, 43.73], [7.42, 43.74]],
    note: null,
  });
  await controller.create({
    kind: "area",
    purpose: "note",
    ring: [[7.41, 43.73], [7.42, 43.73], [7.42, 43.74]],
    note: null,
  });
  await controller.markStation("s1", "cleared");
  const snapshot = ready(controller);
  expect(snapshot.constraints.map((c) => c.kind)).toEqual(["area", "station"]);
  expect(snapshot.constraints.every((c) => c.enabled)).toBe(true);

  const area = snapshot.constraints[0]!;
  controller.toggle(area.annotationId);
  const off = ready(controller);
  expect(off.constraints[0]!.enabled).toBe(false);
  expect(off.constraints[1]!.enabled).toBe(true);
  expect(cache.off).toEqual([area.annotationId]);
  // Switched off, the drawing is a plain note again.
  expect(off.drawn[0]!.shape).toMatchObject({ purpose: "note" });
  expect(off.annotations[0]!.shape).toMatchObject({ purpose: "eliminate" });
  controller.toggle(area.annotationId);
  expect(ready(controller).constraints[0]!.enabled).toBe(true);
});

test("a station has one mark: a new one edits it, the same one leaves it, none removes it", async () => {
  const { controller, game } = setup();
  await settled();
  await controller.markStation("s1", "suspect");
  await controller.markStation("s1", "suspect");
  expect(game.records.map((r) => r.type)).toEqual([ADD]);
  await controller.markStation("s1", "photo_match");
  expect(game.records.map((r) => r.type)).toEqual([ADD, EDIT]);
  expect(game.records[1]!.payload).toMatchObject({
    annotationId: annotationIdOf(game.records[0]!.requestId),
    shape: { kind: "station", stationId: "s1", mark: "photo_match" },
  });
  expect(ready(controller).annotations).toHaveLength(1);
  await controller.markStation("s1", undefined);
  expect(game.records.map((r) => r.type)).toEqual([ADD, EDIT, DELETE]);
  expect(ready(controller).annotations).toHaveLength(0);
});

test("undo takes the last change of this device back", async () => {
  const { controller, game } = setup();
  await settled();
  const id = await controller.create({
    kind: "pin",
    point: [7.4, 43.7],
    note: null,
  });
  expect(ready(controller).canUndo).toBe(true);
  await controller.undo();
  expect(game.records.map((r) => r.type)).toEqual([ADD, DELETE]);
  expect(game.records[1]!.payload).toMatchObject({ annotationId: id });
  expect(ready(controller).annotations).toHaveLength(0);
  expect(ready(controller).canUndo).toBe(false);
});

test("a change the server refused is told once and dropped from the outbox", async () => {
  const { controller, game } = setup();
  await settled();
  await controller.create({ kind: "pin", point: [7.4, 43.7], note: null });
  const record = game.records[0]!;
  game.reject(record.requestId, "annotation.limit");
  expect(ready(controller).notice).toBe("annotation.limit");
  expect(game.dismissed).toEqual([record.requestId]);
  controller.dismissNotice();
  expect(ready(controller).notice).toBeUndefined();
});

test("the list asks the map to show or edit a note", async () => {
  const { controller, feed } = setup();
  await settled();
  feed.frame([item("ann_a", pin(7.4, 43.7), 1)]);
  controller.show("ann_a");
  expect(ready(controller).selected).toBe("ann_a");
  expect(ready(controller).focus).toEqual({ id: "ann_a", n: 1 });
  controller.edit("ann_a");
  expect(ready(controller).edit).toEqual({ id: "ann_a", n: 2 });
  controller.select(undefined);
  expect(ready(controller).selected).toBeUndefined();
});
