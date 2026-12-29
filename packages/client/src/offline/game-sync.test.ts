import type { StreamItem } from "@jetlag/api/realtime";
import { describe, expect, test } from "vitest";
import { ApiProblemError } from "../problems.ts";
import { RealtimeClient } from "../realtime.ts";
import {
  FakeHttp,
  FakeSocket,
  fixedRandom,
  flush,
  gameView,
  item,
  ManualTime,
  seconds,
  T0,
  welcome,
} from "../testing.ts";
import { TABLE } from "./durable.ts";
import { type GameFold, GameSync, type WireGameView } from "./game-sync.ts";
import { LowBandwidth } from "./low-bandwidth.ts";
import type { OutboxRecord } from "./outbox.ts";
import { type OutboxRig, outboxRig } from "./testing.ts";

// A toy game, folded the way a rules machine is: a list of chat lines and a
// count of answers. `evolve` is pure.
interface Toy {
  lines: string[];
  answers: number;
}
type ToyEvent =
  | { type: "Chat"; text: string }
  | { type: "Answered" };

const toy: GameFold<Toy, ToyEvent> = {
  initial: () => ({ lines: [], answers: 0 }),
  evolve: (state, event) =>
    event.type === "Chat"
      ? { ...state, lines: [...state.lines, event.text] }
      : { ...state, answers: state.answers + 1 },
  decode(item) {
    const data = item.data as { text?: string };
    if (item.type === "Chat") return { type: "Chat", text: data.text ?? "" };
    if (item.type === "Answered") return { type: "Answered" };
    return undefined;
  },
  predict(record: OutboxRecord) {
    return record.type === "Chat"
      ? [{ type: "Chat", text: record.payload as string }]
      : [];
  },
};

function chat(
  seq: number,
  text: string,
  over: Partial<StreamItem> & { intentId?: string } = {},
): StreamItem {
  const { intentId, ...rest } = over;
  return item(seq, {
    type: "Chat",
    data: { text, ...(intentId === undefined ? {} : { intentId }) },
    ...rest,
  });
}

interface Rig extends OutboxRig {
  pages: Map<string, StreamItem[]>;
  pageCalls: { stream: string; from: number }[];
  /** What `/view` answers; by default the viewer's `pages`. */
  view?: WireGameView;
  viewCalls: number;
  open(
    over?: { durable?: OutboxRig["durable"] },
  ): Promise<GameSync<Toy, ToyEvent>>;
}

async function rig(fold: GameFold<Toy, ToyEvent> = toy): Promise<Rig> {
  const base = await outboxRig();
  const pages = new Map<string, StreamItem[]>();
  const pageCalls: { stream: string; from: number }[] = [];
  const r: Rig = {
    ...base,
    pages,
    pageCalls,
    viewCalls: 0,
    open: () =>
      GameSync.open({
        game: "g1",
        durable: base.durable,
        outbox: base.outbox,
        fold,
        connectivity: base.connectivity,
        loadView: () => {
          r.viewCalls++;
          return Promise.resolve(
            r.view ?? gameView(Object.fromEntries(pages)),
          );
        },
        streamPage: ({ stream, from, limit }) => {
          pageCalls.push({ stream, from });
          const all = pages.get(stream) ?? [];
          const items = all.filter((i) => i.seq > from).slice(0, limit);
          const last = items.at(-1)?.seq ?? from;
          const head = all.at(-1)?.seq ?? 0;
          return Promise.resolve({
            stream,
            items,
            head,
            nextFrom: last < head ? last : null,
          });
        },
      }),
  };
  return r;
}

describe("an event that needs the whole log", () => {
  // "Drop" takes back the line before it: a toy of a correction. Folding it
  // step by step cannot do that, so it asks for the log.
  type Logged = ToyEvent | { type: "Drop" };
  const logFold: GameFold<Toy, ToyEvent> = {
    ...toy,
    decode: (item) =>
      item.type === "Drop" ? { type: "Drop" } as never : toy.decode(item, ""),
    needsLog: (event) => (event as Logged).type === "Drop",
    foldLog: (events) => {
      const lines: string[] = [];
      for (const e of events as Logged[]) {
        if (e.type === "Chat") lines.push(e.text);
        if (e.type === "Drop") lines.pop();
      }
      return { lines, answers: 0 };
    },
  };

  test("is folded from the whole log, and later events follow it", async () => {
    const r = await rig(logFold);
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a"), chat(2, "b")] });
    expect(sync.confirmed().lines).toEqual(["a", "b"]);
    await sync.apply({ stream: "s", items: [item(3, { type: "Drop" })] });
    expect(sync.confirmed().lines).toEqual(["a"]);
    await sync.apply({ stream: "s", items: [chat(4, "c")] });
    expect(sync.confirmed().lines).toEqual(["a", "c"]);
    // A restart folds the stored log the same way.
    const again = await r.open();
    expect(again.confirmed().lines).toEqual(["a", "c"]);
  });
});

describe("applying events", () => {
  test("stores events and the cursor, and a restart restores both", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({
      stream: "seeker_side",
      items: [chat(1, "a"), chat(2, "b")],
    });
    expect(sync.cursors()).toEqual([{ stream: "seeker_side", seq: 2 }]);
    expect(sync.confirmed().lines).toEqual(["a", "b"]);

    // The page is reloaded: a new GameSync on the same durable store.
    const again = await r.open();
    expect(again.cursors()).toEqual([{ stream: "seeker_side", seq: 2 }]);
    expect(again.confirmed().lines).toEqual(["a", "b"]);
    expect(again.items().map((i) => i.seq)).toEqual([1, 2]);
    expect(again.basedOnSeq()).toBe(2);
  });

  test("items at or below the cursor are ignored", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a"), chat(2, "b")] });
    await sync.apply({ stream: "s", items: [chat(2, "b"), chat(3, "c")] });
    expect(sync.items().map((i) => i.seq)).toEqual([1, 2, 3]);
    expect(sync.confirmed().lines).toEqual(["a", "b", "c"]);
  });

  test("an item that is not part of the state is stored and skipped by the fold", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({
      stream: "s",
      items: [item(1, { type: "Marker", data: {} }), chat(2, "a")],
    });
    expect(sync.items()).toHaveLength(2);
    expect(sync.confirmed().lines).toEqual(["a"]);
  });

  test("events of two streams fold in server time order, whatever order they arrive in", async () => {
    const r = await rig();
    const sync = await r.open();
    const at = (s: number) =>
      T0.add(seconds(s)).toString({
        fractionalSecondDigits: 3,
      });
    await sync.apply({ stream: "b", items: [chat(1, "late", { at: at(5) })] });
    await sync.apply({ stream: "a", items: [chat(1, "early", { at: at(1) })] });
    expect(sync.confirmed().lines).toEqual(["early", "late"]);
    const again = await r.open();
    expect(again.confirmed().lines).toEqual(["early", "late"]);
  });

  test("a failed write changes nothing", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    const bad = chat(2, "b");
    // A value that JSON cannot carry fails the commit.
    (bad as { data: unknown }).data = { text: 1n };
    await expect(sync.apply({ stream: "s", items: [bad] })).rejects
      .toBeDefined();
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 1 }]);
    expect(sync.confirmed().lines).toEqual(["a"]);
  });
});

describe("pending overlay and reconciliation", () => {
  test("an optimistic intent shows at once and is not shown twice when its event arrives", async () => {
    const r = await rig();
    const sync = await r.open();
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Chat",
      payload: "hello",
    });
    expect(sync.confirmed().lines).toEqual([]);
    expect(sync.rendered().lines).toEqual(["hello"]);
    expect(sync.pending().map((p) => p.requestId)).toEqual([record.requestId]);

    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    // Delivered, and the server said where its events land: still overlaid.
    expect(r.outbox.get(record.requestId)?.status).toBe("delivered");
    expect(sync.rendered().lines).toEqual(["hello"]);

    // The event arrives carrying the intent id.
    await sync.apply({
      stream: "s",
      items: [chat(1, "hello", { intentId: record.requestId })],
    });
    expect(sync.confirmed().lines).toEqual(["hello"]);
    expect(sync.rendered().lines).toEqual(["hello"]);
    expect(sync.overlayRecords()).toEqual([]);
  });

  test("the event arriving before the answer does not double the line", async () => {
    const r = await rig();
    const sync = await r.open();
    r.server.hold = new Promise(() => {});
    const record = await r.outbox.submit({
      game: "g1",
      type: "Chat",
      payload: "hi",
    });
    await flush();
    expect(r.outbox.get(record.requestId)?.status).toBe("sending");
    expect(sync.rendered().lines).toEqual(["hi"]);
    await sync.apply({
      stream: "s",
      items: [chat(1, "hi", { intentId: record.requestId })],
    });
    expect(sync.rendered().lines).toEqual(["hi"]);
  });

  test("a queued intent is shown as pending but never applied to the state", async () => {
    const r = await rig();
    const sync = await r.open();
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Answer",
      payload: {},
    });
    expect(sync.pending().map((p) => p.requestId)).toEqual([record.requestId]);
    expect(sync.rendered()).toEqual(sync.confirmed());
    expect(sync.rendered().answers).toBe(0);
  });

  test("a rejected optimistic intent is rolled back, and the reason stays on the record", async () => {
    const r = await rig();
    const sync = await r.open();
    r.server.refuse.set("Chat", { code: "chat.zipped_lip", params: {} });
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Chat",
      payload: "psst",
    });
    expect(sync.rendered().lines).toEqual(["psst"]);
    let changes = 0;
    sync.onChange(() => changes++);
    r.connectivity.setNetwork(true);
    r.outbox.connectivityChanged();
    await flush();
    expect(sync.rendered().lines).toEqual([]);
    expect(changes).toBeGreaterThan(0);
    expect(r.outbox.deliveryState(record.requestId)).toEqual({
      kind: "rejected",
      code: "chat.zipped_lip",
      params: {},
    });
  });

  test("queued while offline, reload, replay: the server applies each intent once", async () => {
    const r = await rig();
    const sync = await r.open();
    r.connectivity.setNetwork(false);
    for (const text of ["one", "two", "three"]) {
      await r.outbox.submit({ game: "g1", type: "Chat", payload: text });
    }
    await r.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    expect(sync.rendered().lines).toEqual(["one", "two", "three"]);

    // Reload: everything is read back from the durable store.
    r.outbox.stop();
    const outbox = await r.reopen();
    const reloaded = await GameSync.open({
      game: "g1",
      durable: r.durable,
      outbox,
      fold: toy,
      streamPage: () => Promise.reject(new Error("no http")),
      loadView: () => Promise.reject(new Error("no view")),
    });
    expect(reloaded.rendered().lines).toEqual(["one", "two", "three"]);
    expect(reloaded.pending()).toHaveLength(4);

    r.connectivity.setNetwork(true);
    outbox.connectivityChanged();
    await flush();
    expect(r.server.applied.map((a) => a.type)).toEqual([
      "Chat",
      "Chat",
      "Chat",
      "Answer",
    ]);
    expect(outbox.pending()).toEqual([]);
    outbox.stop();
  });
});

describe("privacy", () => {
  test("a change of viewer class empties the cache before anything else is stored", async () => {
    const r = await rig();
    const sync = await r.open();
    sync.subscribed({
      view: "hider_team",
      streams: [{ stream: "hider", head: 1 }],
    });
    r.pages.set("hider", [chat(1, "secret hider answer")]);
    await sync.apply({ stream: "hider", items: [] });
    expect(sync.confirmed().lines).toEqual(["secret hider answer"]);

    // The same device, now a seeker. The server sends only the seeker stream.
    sync.subscribed({
      view: "seeker_side",
      streams: [{ stream: "seekers", head: 0 }],
    });
    await sync.apply({ stream: "seekers", items: [chat(1, "public")] });
    expect(sync.view()).toBe("seeker_side");
    expect(sync.confirmed().lines).toEqual(["public"]);
    expect(sync.items().map((i) => i.data)).toEqual([{ text: "public" }]);
    const stored = await r.durable.list(TABLE.event);
    expect(JSON.stringify(stored)).not.toContain("secret");
    const again = await r.open();
    expect(again.cursors()).toEqual([{ stream: "seekers", seq: 1 }]);
    expect(JSON.stringify(again.items())).not.toContain("secret");
  });

  test("a stream the server no longer lists is dropped", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "old", items: [chat(1, "old")] });
    await sync.apply({ stream: "new", items: [chat(1, "new")] });
    sync.subscribed({
      view: "seeker_side",
      streams: [{ stream: "new", head: 1 }],
    });
    await sync.apply({ stream: "new", items: [] });
    expect(sync.cursors()).toEqual([{ stream: "new", seq: 1 }]);
    expect(sync.confirmed().lines).toEqual(["new"]);
  });

  test("rebind drops the stream and continues after the given seq", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "hider", items: [chat(1, "a"), chat(2, "b")] });
    await sync.rebind({ stream: "hider", seq: 2, view: "seeker_side" });
    expect(sync.items()).toEqual([]);
    expect(sync.confirmed().lines).toEqual([]);
    expect(sync.cursors()).toEqual([{ stream: "hider", seq: 2 }]);
    expect(sync.view()).toBe("seeker_side");
    expect(JSON.stringify(await r.durable.list(TABLE.event))).not.toContain(
      '"a"',
    );
    await sync.apply({ stream: "hider", items: [chat(3, "c")] });
    expect(sync.confirmed().lines).toEqual(["c"]);
  });

  test("rebind to a stream that starts at a floor takes the public history below it from the view", async () => {
    const r = await rig();
    const sync = await r.open();
    // The view of the new hider stream: the game's public history below its
    // floor (seq 1 and 2), then what is above it.
    r.pages.set("hider", [chat(1, "old"), chat(2, "older"), chat(5, "new")]);
    await sync.rebind({ stream: "hider", seq: 4, view: "hider_team" });
    expect(sync.items().map((i) => i.seq)).toEqual([1, 2, 5]);
    expect(sync.confirmed().lines).toEqual(["old", "older", "new"]);
    expect(sync.cursors()).toEqual([{ stream: "hider", seq: 5 }]);
    // Live items after the floor go on from there.
    await sync.apply({ stream: "hider", items: [chat(6, "live")] });
    expect(sync.confirmed().lines).toEqual(["old", "older", "new", "live"]);
  });

  test("leaving the game drops its cache but not the outbox", async () => {
    const r = await rig();
    const sync = await r.open();
    r.connectivity.setNetwork(false);
    await r.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    sync.ended("forbidden");
    await flush();
    expect(sync.items()).toEqual([]);
    expect(await r.durable.list(TABLE.event)).toEqual([]);
    expect(await r.durable.list(TABLE.cursor)).toEqual([]);
    expect(r.outbox.pending("g1")).toHaveLength(1);
  });
});

describe("history and resync", () => {
  test("a stream never read before is loaded over HTTP from the start", async () => {
    const r = await rig();
    const sync = await r.open();
    r.pages.set("s", [chat(1, "a"), chat(2, "b"), chat(3, "c")]);
    sync.subscribed({
      view: "seeker_side",
      streams: [{ stream: "s", head: 3 }],
    });
    // The first live event waits for the history.
    await sync.apply({ stream: "s", items: [chat(4, "d")] });
    expect(r.pageCalls).toEqual([{ stream: "s", from: 0 }]);
    expect(sync.confirmed().lines).toEqual(["a", "b", "c", "d"]);
    expect(sync.catchingUp()).toBe(false);
  });

  test("a stream the viewer may only read from a floor is loaded from /view", async () => {
    const r = await rig();
    const sync = GameSync.open({
      game: "g1",
      durable: r.durable,
      outbox: r.outbox,
      fold: toy,
      streamPage: () =>
        Promise.reject(
          new ApiProblemError({
            type: "about:blank",
            status: 409,
            code: "stream.resync_required",
            params: {},
            requestId: "r",
          }),
        ),
      loadView: () =>
        Promise.resolve(gameView({ s: [chat(5, "e"), chat(6, "f")] })),
    });
    const s = await sync;
    s.subscribed({ view: "seeker_side", streams: [{ stream: "s", head: 6 }] });
    await s.apply({ stream: "s", items: [chat(7, "g")] });
    expect(s.items().map((i) => i.seq)).toEqual([5, 6, 7]);
    expect(s.confirmed().lines).toEqual(["e", "f", "g"]);
  });

  test("a stream with a cursor is not loaded again", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    sync.subscribed({
      view: "seeker_side",
      streams: [{ stream: "s", head: 5 }],
    });
    expect(sync.catchingUp()).toBe(true);
    await sync.apply({ stream: "s", items: [chat(2, "b")] });
    expect(r.pageCalls).toEqual([]);
    expect(sync.catchingUp()).toBe(true);
    await sync.apply({
      stream: "s",
      items: [chat(3, "c"), chat(4, "d"), chat(5, "e")],
    });
    expect(sync.catchingUp()).toBe(false);
  });

  test("catch-up progress reaches connectivity", async () => {
    const r = await rig();
    const sync = await r.open();
    r.connectivity.setRealtime({ kind: "live" });
    expect(r.connectivity.state().kind).toBe("live");
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    sync.subscribed({
      view: "seeker_side",
      streams: [{ stream: "s", head: 3 }],
    });
    await sync.apply({ stream: "s", items: [chat(2, "b")] });
    expect(r.connectivity.state().kind).toBe("catching_up");
    await sync.apply({ stream: "s", items: [chat(3, "c")] });
    expect(r.connectivity.state().kind).toBe("live");
  });

  test("a history load that fails fails the next apply, so the socket reopens", async () => {
    const r = await rig();
    const sync = GameSync.open({
      game: "g1",
      durable: r.durable,
      outbox: r.outbox,
      fold: toy,
      streamPage: () => Promise.reject(new Error("offline")),
      loadView: () => Promise.reject(new Error("no view")),
    });
    const s = await sync;
    s.subscribed({ view: "seeker_side", streams: [{ stream: "s", head: 3 }] });
    await expect(s.apply({ stream: "s", items: [chat(4, "d")] })).rejects
      .toThrow("offline");
    // After the reconnect the same call tries again.
    s.subscribed({ view: "seeker_side", streams: [{ stream: "s", head: 3 }] });
    await expect(s.apply({ stream: "s", items: [chat(4, "d")] })).rejects
      .toThrow("offline");
  });

  test("cursor_ahead replaces the stream with what /view holds", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({
      stream: "s",
      items: [chat(1, "x"), chat(2, "y"), chat(3, "z")],
    });
    r.pages.set("s", [chat(1, "a"), chat(2, "b")]);
    const seq = await sync.resync({ stream: "s", reason: "cursor_ahead" });
    expect(seq).toBe(2);
    expect(sync.confirmed().lines).toEqual(["a", "b"]);
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 2 }]);
  });

  test("too_far_behind extends the stream from /view and keeps what it has", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a"), chat(2, "b")] });
    r.pages.set("s", [chat(1, "a"), chat(2, "b"), chat(3, "c"), chat(4, "d")]);
    const seq = await sync.resync({ stream: "s", reason: "too_far_behind" });
    expect(seq).toBe(4);
    expect(sync.confirmed().lines).toEqual(["a", "b", "c", "d"]);
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 4 }]);
    expect(r.pageCalls).toEqual([]);
    expect(sync.summary()?.status).toBe("in_progress");
  });

  test("a /view that starts past the cursor replaces the stream", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "old"), chat(2, "old")] });
    // The viewer may read from seq 5 on: what it holds is below the floor.
    r.view = gameView({ s: [chat(5, "e"), chat(6, "f")] });
    const seq = await sync.resync({ stream: "s", reason: "too_far_behind" });
    expect(seq).toBe(6);
    expect(sync.items().map((i) => i.seq)).toEqual([5, 6]);
    expect(sync.confirmed().lines).toEqual(["e", "f"]);
    // It was stored, not only held in memory.
    const again = await r.open();
    expect(again.items().map((i) => i.seq)).toEqual([5, 6]);
    expect(again.cursors()).toEqual([{ stream: "s", seq: 6 }]);
  });

  test("a stream with nothing readable before its head gets that cursor", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    r.view = gameView({ s: [] });
    r.view.streams[0]!.head = 9;
    const seq = await sync.resync({ stream: "s", reason: "too_far_behind" });
    expect(seq).toBe(9);
    expect(sync.items()).toEqual([]);
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 9 }]);
  });

  test("a resync changes only its stream and the outbox is untouched", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    await sync.apply({ stream: "t", items: [chat(1, "t1"), chat(2, "t2")] });
    r.connectivity.setNetwork(false);
    await r.outbox.submit({ game: "g1", type: "Answer", payload: {} });
    r.view = gameView({
      s: [chat(1, "a"), chat(2, "b")],
      t: [chat(1, "t1")],
    });
    await sync.resync({ stream: "s", reason: "too_far_behind" });
    expect(sync.cursors()).toEqual([
      { stream: "s", seq: 2 },
      { stream: "t", seq: 2 },
    ]);
    expect(r.outbox.records("g1")).toHaveLength(1);
  });

  test("concurrent resyncs share one /view request", async () => {
    const r = await rig();
    const sync = await r.open();
    r.pages.set("s", [chat(1, "a")]);
    r.pages.set("t", [chat(1, "b")]);
    await Promise.all([
      sync.resync({ stream: "s", reason: "too_far_behind" }),
      sync.resync({ stream: "t", reason: "too_far_behind" }),
    ]);
    expect(r.viewCalls).toBe(1);
    expect(sync.items().map((i) => i.seq)).toEqual([1, 1]);
  });

  test("a /view of another viewer class replaces every stream", async () => {
    const r = await rig();
    const sync = await r.open();
    sync.subscribed({
      view: "hider_team",
      streams: [{ stream: "hider_team", head: 0 }],
    });
    await sync.apply({ stream: "hider_team", items: [chat(1, "secret")] });
    r.view = gameView(
      { seeker_side: [chat(1, "public")], user_private: [] },
      { view: "seeker_side" },
    );
    const seq = await sync.resync({
      stream: "seeker_side",
      reason: "too_far_behind",
    });
    expect(seq).toBe(1);
    expect(sync.view()).toBe("seeker_side");
    expect(sync.items("hider_team")).toEqual([]);
    expect(sync.items("seeker_side")).toHaveLength(1);
    expect(sync.confirmed().lines).toEqual(["public"]);
    expect(sync.cursors().map((c) => c.stream).sort()).toEqual([
      "seeker_side",
      "user_private",
    ]);
  });

  test("refreshFromView merges every stream and leaves one that is ahead", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({ stream: "s", items: [chat(1, "a")] });
    await sync.apply({ stream: "t", items: [chat(1, "x"), chat(2, "y")] });
    r.view = gameView({
      s: [chat(1, "a"), chat(2, "b")],
      // The snapshot was taken before t's second event arrived live.
      t: [chat(1, "x")],
    });
    const summary = await sync.refreshFromView();
    expect(summary.role).toBe("seeker");
    expect(sync.cursors()).toEqual([
      { stream: "s", seq: 2 },
      { stream: "t", seq: 2 },
    ]);
    expect(sync.items("t").map((i) => i.seq)).toEqual([1, 2]);
  });

  test("the summary survives a restart", async () => {
    const r = await rig();
    const sync = await r.open();
    r.view = gameView({}, { status: "completed", role: "spectator" });
    await sync.refreshFromView();
    const again = await r.open();
    expect(again.summary()?.status).toBe("completed");
    expect(again.summary()?.role).toBe("spectator");
  });

  test("a failed /view load leaves the cache as it was", async () => {
    const r = await rig();
    const sync = await GameSync.open({
      game: "g1",
      durable: r.durable,
      outbox: r.outbox,
      fold: toy,
      streamPage: () => Promise.reject(new Error("unused")),
      loadView: () => Promise.reject(new Error("offline")),
    });
    await sync.apply({ stream: "s", items: [chat(1, "x")] });
    await expect(sync.resync({ stream: "s", reason: "too_far_behind" })).rejects
      .toThrow("offline");
    expect(sync.items()).toHaveLength(1);
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 1 }]);
  });

  test("a delivered intent stays shown until its own stream has applied its seq", async () => {
    const r = await rig();
    const sync = await r.open();
    await sync.apply({
      stream: "user_private",
      items: [chat(1, "p"), chat(2, "q"), chat(3, "r"), chat(4, "s")],
    });
    r.connectivity.setNetwork(false);
    const record = await r.outbox.submit({
      game: "g1",
      type: "Chat",
      payload: "mine",
    });
    await r.outbox.settleFromCourier(record.requestId, {
      ok: true,
      receivedAt: r.clock.now(),
      streamSeq: 3,
      stream: "seeker_side",
    });
    // Another stream is ahead of seq 3; that does not cover it.
    expect(sync.rendered().lines).toContain("mine");
    await sync.apply({
      stream: "seeker_side",
      items: [chat(1, "a"), chat(2, "b"), chat(3, "mine")],
    });
    expect(sync.rendered().lines.filter((l) => l === "mine")).toHaveLength(1);
  });
});

describe("locations", () => {
  const loc = (subject: string, lat: number) => ({
    subject,
    at: T0.toString({ fractionalSecondDigits: 3 }),
    lat,
    lng: 8,
    acc: 5,
  });

  test("latest wins per subject, and nothing is stored", async () => {
    const r = await rig();
    const sync = await r.open();
    sync.locations([loc("a", 1), loc("b", 2)]);
    sync.locations([loc("a", 3)]);
    expect(sync.locationItems().map((l) => [l.subject, l.lat])).toEqual([
      ["a", 3],
      ["b", 2],
    ]);
    expect(await r.durable.list(TABLE.event)).toEqual([]);
    expect((await r.open()).locationItems()).toEqual([]);
  });

  test("in low-bandwidth mode a subject is updated at most every 15 s", async () => {
    const r = await rig();
    const low = new LowBandwidth({
      local: r.time,
      timers: r.time,
      setting: "on",
    });
    const sync = await GameSync.open({
      game: "g1",
      durable: r.durable,
      outbox: r.outbox,
      fold: toy,
      streamPage: () => Promise.reject(new Error("unused")),
      loadView: () => Promise.reject(new Error("no view")),
      lowBandwidth: low,
      local: r.time,
    });
    sync.locations([loc("a", 1)]);
    r.time.advance(seconds(5));
    sync.locations([loc("a", 2), loc("b", 9)]);
    expect(sync.locationItems().map((l) => [l.subject, l.lat])).toEqual([
      ["a", 1],
      ["b", 9],
    ]);
    r.time.advance(seconds(11));
    sync.locations([loc("a", 3)]);
    expect(sync.locationItems().find((l) => l.subject === "a")?.lat).toBe(3);
  });
});

describe("with the realtime client", () => {
  function realtime() {
    const time = new ManualTime();
    const http = new FakeHttp(time);
    const sockets: FakeSocket[] = [];
    const client = new RealtimeClient({
      url: "wss://example.test/v1/ws",
      client: "test/1",
      http: http.asHttp(),
      local: time,
      timers: time,
      random: fixedRandom(1),
      openSocket: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket.asWebSocket();
      },
    });
    const live = async () => {
      await flush();
      const socket = sockets.at(-1)!;
      socket.open();
      socket.receive(welcome());
      await flush();
      return socket;
    };
    return { time, client, sockets, live };
  }

  const subOk = (id: number, head: number) => ({
    t: "subOk",
    id,
    game: "g1",
    view: "seeker_side",
    streams: [{ stream: "s", head }],
  });
  const ev = (seq: number, text: string) => ({
    t: "ev",
    game: "g1",
    s: "s",
    ...chat(seq, text),
  });

  test("a page reload resumes from the stored cursor and applies each event once", async () => {
    const r = await rig();
    const rt = realtime();
    const sync = await r.open();
    rt.client.start();
    rt.client.subscribe("g1", sync, sync.cursors());
    let socket = await rt.live();
    socket.receive(subOk(2, 0));
    socket.receive(ev(1, "a"));
    socket.receive(ev(2, "b"));
    await flush();
    expect(sync.confirmed().lines).toEqual(["a", "b"]);

    // The page reloads: a fresh realtime client and sync on the same store.
    rt.client.stop();
    const rt2 = realtime();
    const reloaded = await r.open();
    rt2.client.start();
    rt2.client.subscribe("g1", reloaded, reloaded.cursors());
    socket = await rt2.live();
    expect(socket.frames("sub")[0]).toMatchObject({
      from: [{ stream: "s", seq: 2 }],
    });
    socket.receive(subOk(2, 3));
    // The server resends what the client has not confirmed, and then a live
    // copy of the same event.
    socket.receive({
      t: "evs",
      game: "g1",
      s: "s",
      from: 2,
      items: [chat(2, "b"), chat(3, "c")],
    });
    socket.receive(ev(3, "c"));
    await flush();
    expect(reloaded.confirmed().lines).toEqual(["a", "b", "c"]);
    expect(reloaded.items().map((i) => i.seq)).toEqual([1, 2, 3]);
  });

  test("a handler that cannot store makes the socket reopen and the events come again", async () => {
    const r = await rig();
    const rt = realtime();
    const sync = await r.open();
    rt.client.start();
    rt.client.subscribe("g1", sync, sync.cursors());
    const socket = await rt.live();
    socket.receive(subOk(2, 0));
    // The disk refuses the first write.
    const commit = r.durable.commit.bind(r.durable);
    let failures = 1;
    r.durable.commit = (ops) =>
      failures-- > 0 ? Promise.reject(new Error("disk full")) : commit(ops);
    socket.receive(ev(1, "a"));
    await flush();
    expect(sync.cursors()).toEqual([]);
    rt.time.advance(seconds(5));
    const again = await rt.live();
    expect(rt.sockets.length).toBe(2);
    // The same event comes again after the reconnect, and is stored.
    again.receive(subOk(2, 1));
    again.receive({
      t: "evs",
      game: "g1",
      s: "s",
      from: 1,
      items: [chat(1, "a")],
    });
    await flush();
    expect(sync.confirmed().lines).toEqual(["a"]);
  });
});

describe("the same events reaching the cache twice at once", () => {
  test("are folded once: a push that overlaps a page of its own stream", async () => {
    const r = await rig();
    const sync = await r.open();
    const items = [chat(1, "a"), chat(2, "b"), chat(3, "c")];
    // Neither call has stored anything when the other starts.
    await Promise.all([
      sync.apply({ stream: "s", items }),
      sync.apply({ stream: "s", items: [...items, chat(4, "d")] }),
    ]);
    expect(sync.confirmed().lines).toEqual(["a", "b", "c", "d"]);
    expect(sync.items("s").map((i) => i.seq)).toEqual([1, 2, 3, 4]);
    expect(sync.cursors()).toEqual([{ stream: "s", seq: 4 }]);
  });
});
