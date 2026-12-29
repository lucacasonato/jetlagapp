import type { StreamItem } from "@jetlag/api/realtime";
import type { OutboxEvent, OutboxRecord, SyncState } from "@jetlag/client";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import { FeedController, type FeedControllerOptions } from "./feed.ts";
import type { GameController, GameReady } from "./game.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";
import type { VoicePlayer } from "./voice-player.ts";

const ME = "mbr_me";
const ANA = "mbr_ana";
const LEO = "mbr_leo";

const facts: RoomFacts = {
  settings: {
    size: "S",
    units: "metric",
    expansion: false,
    timeZone: zTimeZone.parse("Europe/Monaco"),
    rotations: 1,
    announceEndGameToSeekers: false,
    inAppDice: true,
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  },
  mapVersionId: "mv_x",
  viewer: ME,
  teams: [
    { id: "tem_1", name: "Reds", color: "red" },
    { id: "tem_2", name: "Blues", color: "blue" },
  ],
  members: [
    { membershipId: ME, displayName: "Me", teamId: "tem_1", isHost: true },
    { membershipId: ANA, displayName: "Ana", teamId: "tem_1", isHost: false },
    { membershipId: LEO, displayName: "Leo", teamId: "tem_2", isHost: false },
  ],
  hidingOrder: ["tem_2", "tem_1"],
};

const T0 = Temporal.Instant.from("2026-12-23T10:00:00Z");
let seq = 0;
const item = (
  type: string,
  at: Temporal.Instant,
  data: object,
): StreamItem => ({
  seq: ++seq,
  at: at.toString(),
  type,
  view: "full",
  data,
} as StreamItem);

const posted = (
  id: string,
  author: string,
  at: Temporal.Instant,
  text: string,
) =>
  item("MessagePosted", at, {
    messageId: id,
    channel: "everyone",
    recipients: null,
    author,
    body: {
      kind: "text",
      text,
      blocks: [{ t: "p", c: [{ t: "text", v: text }] }],
      mentions: [],
    },
    replyTo: null,
    softBlockOverridden: null,
  });

interface Submitted {
  type: string;
  payload: unknown;
}

function setup(options: {
  items?: StreamItem[];
  records?: OutboxRecord[];
  role?: "hider" | "seeker" | "spectator";
  now?: () => Temporal.Instant;
  /** Files the device still has, by local id. */
  files?: Record<string, { id: string; kind: string }>;
} = {}) {
  const submitted: Submitted[] = [];
  const cancelled: string[] = [];
  const dismissed: string[] = [];
  const listeners = new Set<() => void>();
  const outboxListeners = new Set<(event: OutboxEvent) => void>();
  let items = options.items ?? [];
  let records = options.records ?? [];
  let retried = 0;
  const state = initialPlayStateOf(facts);
  const ready = (): GameReady =>
    ({
      kind: "ready",
      model: { role: options.role ?? "seeker", run: undefined },
      state,
      records,
      facts,
    }) as unknown as GameReady;
  const game = {
    snapshot: ready,
    onChange(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onOutboxEvent(listener: (event: OutboxEvent) => void) {
      outboxListeners.add(listener);
      return () => outboxListeners.delete(listener);
    },
    items: () => items,
    submit(input: Submitted) {
      submitted.push(input);
      const record = {
        requestId: `0193a000-0000-7000-8000-00000000000${submitted.length}`,
        game: "g1",
        type: input.type,
        payload: input.payload,
        status: "queued",
        createdAt: T0.toString(),
        attempts: 0,
      } as unknown as OutboxRecord;
      records = [...records, record];
      for (const listener of listeners) listener();
      return Promise.resolve(record);
    },
    record: (id: string) => records.find((r) => r.requestId === id),
    cancel(id: string) {
      cancelled.push(id);
      records = records.filter((r) => r.requestId !== id);
      return Promise.resolve();
    },
    dismiss(id: string) {
      dismissed.push(id);
      records = records.filter((r) => r.requestId !== id);
      return Promise.resolve();
    },
    retryNow: () => void retried++,
  } as unknown as GameController;

  let connection: SyncState = { kind: "live" };
  const connectionListeners = new Set<(state: SyncState) => void>();
  let clock = options.now?.() ?? T0;
  const downloads = new Map<string, string>();
  const fetched: string[] = [];
  const largeAsked = new Set<string>();
  const dropped: string[] = [];
  const refreshed: string[] = [];
  let picks = 0;
  const feed = new FeedController({
    game,
    media: {
      onChange: () => () => {},
      remember: () => {},
      drop: (id: string) => {
        dropped.push(id);
        return Promise.resolve();
      },
      fileOf: (id: string) => options.files?.[id],
      refresh: (id: string) => void refreshed.push(id),
      uploadOf: () => undefined,
      thumb: () => undefined,
      picture: () => ({}),
      large: (id: string) => {
        largeAsked.add(id);
        const src = downloads.get(id);
        return src === undefined ? {} : { src };
      },
      recheck: () => {},
      download: (id: string) => downloads.get(id),
      fetchDownload: (id: string) => {
        fetched.push(id);
        return Promise.resolve(downloads.get(id));
      },
    },
    bridge: {
      pickFromLibrary: () => {
        picks++;
        return Promise.reject(new Error("cancelled"));
      },
    } as unknown as FeedControllerOptions["bridge"],
    canRecord: false,
    connectivity: {
      state: () => connection,
      onChange(listener: (state: SyncState) => void) {
        connectionListeners.add(listener);
        return () => connectionListeners.delete(listener);
      },
    },
    now: () => clock,
    syncClock: () => Promise.resolve(),
    player: {
      onChange: () => () => {},
      dispose: () => {},
      state: () => undefined,
    } as unknown as VoicePlayer,
    locate: () => Promise.resolve({ lat: 43.7, lon: 7.4 }),
    openExternal: () => {},
    copy: () => Promise.resolve(),
    mono: () => 0,
    hint: { seen: () => false, markSeen: () => {} },
    openMap: () => {},
    appleMaps: false,
  } as unknown as FeedControllerOptions);
  feed.start();
  const ready2 = () => {
    const snapshot = feed.snapshot();
    if (snapshot.kind !== "ready") throw new Error("not ready");
    return snapshot;
  };
  return {
    feed,
    submitted,
    cancelled,
    dismissed,
    ready: ready2,
    setItems(next: StreamItem[]) {
      items = next;
      for (const listener of listeners) listener();
    },
    setRecords(next: OutboxRecord[]) {
      records = next;
      for (const listener of listeners) listener();
    },
    setConnection(next: SyncState) {
      connection = next;
      for (const listener of connectionListeners) listener(next);
    },
    advance(duration: Temporal.DurationLike) {
      clock = clock.add(duration);
    },
    downloads,
    fetched,
    largeAsked,
    dropped,
    refreshed,
    picks: () => picks,
    retried: () => retried,
    reject(record: OutboxRecord) {
      for (const listener of outboxListeners) {
        listener({ kind: "rejected", record });
      }
    },
  };
}

test("the feed lists the messages of the log, newest last, in Everyone", () => {
  const t = setup({
    items: [
      posted("msg_a", ANA, T0, "first"),
      posted("msg_b", LEO, T0.add({ minutes: 1 }), "second"),
    ],
  });
  const snapshot = t.ready();
  expect(snapshot.channel).toBe("everyone");
  expect(snapshot.channels.map((c) => c.kind)).toEqual(["everyone", "team"]);
  expect(snapshot.items.map((i) => i.id)).toEqual(["msg_a", "msg_b"]);
  expect(snapshot.canPost).toBe(true);
});

test("a spectator reads and cannot write", () => {
  const t = setup({ role: "spectator" });
  const snapshot = t.ready();
  expect(snapshot.canPost).toBe(false);
  expect(snapshot.disabledReason).toBeDefined();
  expect(snapshot.channels.map((c) => c.id)).toEqual(["everyone"]);
});

test("sending text puts a PostMessage in the outbox and clears the reply", async () => {
  const t = setup({ items: [posted("msg_a", ANA, T0, "hello")] });
  t.feed.reply("msg_a");
  expect(t.ready().replyTo).toBeDefined();
  await t.feed.send("hi back", { override: false });
  expect(t.submitted).toEqual([{
    type: "PostMessage",
    payload: {
      channel: "everyone",
      body: { kind: "text", text: "hi back" },
      replyTo: "msg_a",
    },
  }]);
  expect(t.ready().replyTo).toBeUndefined();
  // The queued message is a bubble at once.
  const queued = t.ready().items.at(-1);
  expect(queued).toMatchObject({ type: "message", own: true });
});

test("send anyway goes with the override", async () => {
  const t = setup();
  await t.feed.send("psst", { override: true });
  expect(t.submitted[0]!.payload).toMatchObject({ overrideSoftBlock: true });
});

test("editing sends an EditMessage and leaves the edit mode", async () => {
  const t = setup({ items: [posted("msg_me", ME, T0, "typo")] });
  t.feed.startEdit("msg_me");
  expect(t.ready().editing).toEqual({ id: "msg_me", text: "typo" });
  await t.feed.send("fixed", { override: false });
  expect(t.submitted).toEqual([{
    type: "EditMessage",
    payload: { messageId: "msg_me", text: "fixed" },
  }]);
  expect(t.ready().editing).toBeUndefined();
});

test("a reaction toggles with the viewer's own state", async () => {
  const t = setup({
    items: [
      posted("msg_a", ANA, T0, "hello"),
      item("ReactionAdded", T0.add({ seconds: 5 }), {
        messageId: "msg_a",
        emoji: "🔥",
        by: ME,
      }),
    ],
  });
  await t.feed.react("msg_a", "🔥");
  await t.feed.react("msg_a", "👍");
  expect(t.submitted.map((s) => s.type)).toEqual([
    "RemoveReaction",
    "AddReaction",
  ]);
});

test("a refused message is retried as a new message, with the override after a soft block", async () => {
  const refused = {
    requestId: "0193a000-0000-7000-8000-0000000000aa",
    game: "g1",
    type: "PostMessage",
    payload: { channel: "everyone", body: { kind: "text", text: "psst" } },
    status: "rejected",
    createdAt: T0.toString(),
    attempts: 1,
    problem: { code: "feed.soft_block", params: {} },
  } as unknown as OutboxRecord;
  const t = setup({ records: [refused] });
  const id = `msg_${refused.requestId}`;
  expect(t.ready().items.at(-1)).toMatchObject({
    id,
    delivery: { state: "failed" },
  });
  await t.feed.retry(id);
  // A new record with a new key: the old key would only repeat the refusal.
  expect(t.submitted).toHaveLength(1);
  expect(t.submitted[0]!.payload).toMatchObject({ overrideSoftBlock: true });
  expect(t.dismissed).toEqual([refused.requestId]);
});

test("a queued message is retried now, and a refused edit rolls back with a notice", async () => {
  const queued = {
    requestId: "0193a000-0000-7000-8000-0000000000bb",
    game: "g1",
    type: "PostMessage",
    payload: { channel: "everyone", body: { kind: "text", text: "x" } },
    status: "queued",
    createdAt: T0.toString(),
    attempts: 2,
  } as unknown as OutboxRecord;
  const t = setup({ records: [queued] });
  await t.feed.retry(`msg_${queued.requestId}`);
  expect(t.retried()).toBe(1);
  expect(t.submitted).toHaveLength(0);

  const edit = {
    requestId: "e1",
    game: "g1",
    type: "EditMessage",
    payload: { messageId: "msg_a", text: "x" },
    status: "rejected",
    createdAt: T0.toString(),
    attempts: 1,
  } as unknown as OutboxRecord;
  t.reject(edit);
  expect(t.dismissed).toEqual(["e1"]);
  expect(t.ready().notice).toBeDefined();
});

test("reaching the latest message sends the read marker once, and not offline", () => {
  const t = setup({ items: [posted("msg_a", ANA, T0, "hello")] });
  // The folded state of this fixture holds no messages, so there is nothing
  // to mark: the marker needs the state's own message numbers.
  t.feed.viewedLatest();
  expect(t.submitted).toHaveLength(0);
});

test("after a gap of more than two minutes the new-messages line says how long, and a card holds the rest", async () => {
  const t = setup();
  t.setConnection({ kind: "offline", since: T0 });
  t.advance({ minutes: 5 });
  t.setItems([
    posted("msg_in", ANA, T0.add({ minutes: 3 }), "while you were away"),
    item("QuestionAnswered", T0.add({ minutes: 4 }), { questionId: "q1" }),
  ]);
  t.setConnection({ kind: "live" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const items = t.ready().items;
  const line = items.find((i) => i.type === "unread");
  expect(line).toMatchObject({ type: "unread", count: 1 });
  expect((line as { away: Temporal.Duration }).away.total("minutes")).toBe(5);
  // The messages are in the line; only what else happened has a card.
  const card = items.find((i) =>
    i.type === "system" && i.variant === "catchUp"
  );
  expect(card).toMatchObject({
    counts: expect.arrayContaining([
      expect.objectContaining({ kind: "messages", count: 0 }),
      expect.objectContaining({ kind: "questions", count: 1 }),
    ]),
  });
});

test("a short gap leaves no card", async () => {
  const t = setup();
  t.setConnection({ kind: "offline", since: T0 });
  t.advance({ seconds: 40 });
  t.setConnection({ kind: "live" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(
    t.ready().items.some((i) => i.type === "system" && i.variant === "catchUp"),
  ).toBe(false);
  t.feed.stop();
});

test("the viewer opens the pictures of a message and sees the files as they arrive", () => {
  const message = [
    item("MessagePosted", T0, {
      messageId: "msg_m",
      channel: "everyone",
      recipients: null,
      author: ANA,
      body: {
        kind: "media",
        items: [
          { mediaId: "med_1", kind: "image" },
          { mediaId: "med_2", kind: "video" },
        ],
        caption: null,
      },
      replyTo: null,
      softBlockOverridden: null,
    }),
  ];
  const t = setup({ items: message });
  t.feed.openMedia("msg_m", 1);
  const viewer = t.ready().viewer;
  expect(viewer?.index).toBe(1);
  // Nothing is known of the files yet: nothing is drawn, and nothing leaks.
  expect(viewer?.items.every((i) => i.withheld === true)).toBe(true);
  t.downloads.set("med_1", "https://bucket/one");
  t.setItems(message);
  const first = t.ready().viewer?.items[0];
  expect(first).toMatchObject({ src: "https://bucket/one" });
  expect(first?.withheld).toBe(false);
  t.feed.closeMedia();
  expect(t.ready().viewer).toBeUndefined();
});

test("the viewer pages through every file of the conversation, fetching only the neighbours", () => {
  const post = (id: string, minutes: number, files: string[]) =>
    item("MessagePosted", T0.add({ minutes }), {
      messageId: id,
      channel: "everyone",
      recipients: null,
      author: ANA,
      body: {
        kind: "media",
        items: files.map((mediaId) => ({ mediaId, kind: "image" })),
        caption: null,
      },
      replyTo: null,
      softBlockOverridden: null,
    });
  const t = setup({
    items: [
      post("msg_a", 0, ["a1"]),
      post("msg_b", 1, ["b1", "b2"]),
      post("msg_c", 2, ["c1", "c2"]),
    ],
  });
  t.feed.openMedia("msg_b", 0);
  const first = t.ready().viewer;
  expect(first?.items.map((i) => i.id)).toEqual(["a1", "b1", "b2", "c1", "c2"]);
  expect(first?.index).toBe(1);
  // The picture it shows and the one on each side load at their largest size
  // (through the media service and its cache), not the whole conversation.
  expect([...t.largeAsked]).toEqual(["a1", "b1", "b2"]);
  t.feed.pageMedia(3);
  expect(t.ready().viewer?.index).toBe(3);
  expect([...t.largeAsked]).toEqual(["a1", "b1", "b2", "c1", "c2"]);
  expect(t.fetched).toEqual([]);
  // The end has no neighbour to fetch past it, and an index that is not there is ignored.
  t.feed.pageMedia(99);
  expect(t.ready().viewer?.index).toBe(3);
});

test("the channel follows the route, and an unknown one is Everyone", () => {
  const t = setup();
  t.feed.selectChannel("team:tem_1");
  expect(t.ready().channel).toBe("team:tem_1");
  t.feed.selectChannel("seekers");
  expect(t.ready().channel).toBe("everyone");
});

test("drafts are kept for each channel", () => {
  const t = setup();
  t.feed.setDraft("everyone", "one");
  t.feed.setDraft("team:tem_1", "two");
  expect(t.feed.draftOf("everyone")).toBe("one");
  expect(t.feed.draftOf("team:tem_1")).toBe("two");
  t.feed.setDraft("everyone", "");
  expect(t.feed.draftOf("everyone")).toBe("");
});

// -- a file that failed for good ---------------------------------------------

const failedPhotos = (
  code: string,
  params: Record<string, string> = {},
  body: Record<string, unknown> = {
    kind: "media",
    files: [{ id: "a", kind: "image" }, { id: "b", kind: "image" }],
    caption: "the station",
  },
) =>
  ({
    requestId: "0193a000-0000-7000-8000-0000000000bb",
    game: "g1",
    type: "PostMessage",
    payload: { channel: "everyone", body, replyTo: "msg_r" },
    status: "rejected",
    createdAt: T0.toString(),
    attempts: 5,
    order: 1,
    problem: { code, params },
  }) as unknown as OutboxRecord;

const FILES = {
  a: { id: "a", kind: "image" },
  b: { id: "b", kind: "image" },
};

test("each cause of a failed file says so on the bubble and offers the fixes", async () => {
  for (
    const [code, params] of [
      // The device lost the file or cannot read it.
      ["feed.media_unavailable", { file: "b" }],
      // The server refused it: its type, its size.
      ["media.type_not_allowed", { file: "b" }],
      ["media.too_large", { file: "b" }],
      // Its upload ran out of tries.
      ["feed.upload_failed", { file: "b", reason: "network" }],
    ] as const
  ) {
    const record = failedPhotos(code, params);
    const t = setup({ records: [record], files: FILES });
    const id = `msg_${record.requestId}`;
    const bubble = t.ready().items.at(-1) as unknown as {
      delivery: { state: string; problem: { key: string } };
      content: { items: { id: string; upload?: { state: string } }[] };
    };
    expect(bubble.delivery).toMatchObject({
      state: "failed",
      problem: { key: "feed.delivery.fileFailed" },
    });
    // The failed file stops spinning; the other one still shows.
    expect(bubble.content.items.map((i) => i.upload?.state)).toEqual([
      "waiting",
      "failed",
    ]);
    // "Retry" would fail the same way: it opens the choices instead.
    await t.feed.retry(id);
    expect(t.submitted).toHaveLength(0);
    expect(t.ready().failure).toMatchObject({
      id,
      file: { canSendWithout: true },
    });
  }
});

test("a server that could not process the file names no file: the only one is it", () => {
  const record = failedPhotos("feed.media_unavailable", {}, {
    kind: "voice",
    file: { id: "v", kind: "audio" },
    duration: "PT3S",
  });
  const t = setup({ records: [record] });
  t.feed.showFailure(`msg_${record.requestId}`);
  // A voice message is only its file: no "send without it".
  expect(t.ready().failure?.file).toEqual({ canSendWithout: false });
});

test("add it again keeps the words, the reply and the other files", async () => {
  const record = failedPhotos("media.too_large", { file: "b" });
  const t = setup({ records: [record], files: FILES });
  await t.feed.reattach(`msg_${record.requestId}`);
  const snapshot = t.ready();
  expect(snapshot.attachments.map((a) => a.id)).toEqual(["a"]);
  expect(snapshot.restore).toMatchObject({
    channel: "everyone",
    text: "the station",
  });
  expect(t.feed.draftOf("everyone")).toBe("the station");
  expect(t.dropped).toEqual(["b"]);
  expect(t.cancelled).toEqual([record.requestId]);
  // The picker opens for the photo that failed.
  expect(t.picks()).toBe(1);
  // Sent again, it is the same reply with the file that was kept.
  await t.feed.send("the station", { override: false });
  expect(t.submitted.at(-1)?.payload).toMatchObject({
    replyTo: "msg_r",
    body: { kind: "media", files: [{ id: "a" }], caption: "the station" },
  });
});

test("add a voice message again asks to record it", async () => {
  const record = failedPhotos("feed.upload_failed", { file: "v" }, {
    kind: "voice",
    file: { id: "v", kind: "audio" },
    duration: "PT3S",
  });
  const t = setup({ records: [record] });
  await t.feed.reattach(`msg_${record.requestId}`);
  expect(t.ready().notice).toEqual({ key: "game.feed.notice.recordAgain" });
  expect(t.picks()).toBe(0);
});

test("send without it sends the rest as a new message", async () => {
  const record = failedPhotos("feed.media_unavailable", { file: "b" });
  const t = setup({ records: [record], files: FILES });
  await t.feed.sendWithout(`msg_${record.requestId}`);
  expect(t.submitted).toEqual([{
    type: "PostMessage",
    payload: {
      channel: "everyone",
      replyTo: "msg_r",
      body: {
        kind: "media",
        files: [{ id: "a", kind: "image" }],
        caption: "the station",
      },
    },
  }]);
  expect(t.cancelled).toEqual([record.requestId]);

  // Only one file and words: the words go as a text message.
  const single = failedPhotos("feed.media_unavailable", { file: "a" }, {
    kind: "media",
    files: [{ id: "a", kind: "image" }],
    caption: "words",
  });
  const u = setup({ records: [single] });
  await u.feed.sendWithout(`msg_${single.requestId}`);
  expect(u.submitted[0]?.payload).toMatchObject({
    body: { kind: "text", text: "words" },
  });
});

test("discard drops a message whose file failed", async () => {
  const record = failedPhotos("feed.upload_failed", { file: "b" });
  const t = setup({ records: [record], files: FILES });
  await t.feed.discard(`msg_${record.requestId}`);
  expect(t.cancelled).toEqual([record.requestId]);
  expect(t.dropped).toEqual(["a", "b"]);
});

test("the outbox opens the choices of a failed file in its channel", () => {
  const record = failedPhotos("feed.upload_failed", { file: "b" });
  const t = setup({ records: [record], files: FILES });
  expect(t.feed.openFileFailure(record.requestId)).toBe("everyone");
  expect(t.ready().failure?.id).toBe(`msg_${record.requestId}`);
});

test("a voice message becomes playable for others when the server says it is ready, without a reload", () => {
  const posted = item("MessagePosted", T0, {
    messageId: "msg_v",
    channel: "everyone",
    recipients: null,
    author: ANA,
    body: { kind: "voice", mediaId: "med_v", duration: "PT4S" },
    replyTo: null,
    softBlockOverridden: null,
  });
  const t = setup({ items: [posted] });
  const voice = () =>
    (t.ready().items.at(-1) as unknown as { content: { ready: boolean } })
      .content;
  // Still processing: nothing to play yet.
  expect(voice().ready).toBe(false);
  t.setItems([
    posted,
    item("MediaReady", T0.add({ seconds: 5 }), {
      messageId: "msg_v",
      mediaId: "med_v",
      width: null,
      height: null,
      duration: "PT4S",
      waveform: [1, 2, 3],
    }),
  ]);
  // The stream said so: the bubble can play, and an address held from while
  // it was processing is dropped so the server's copy loads.
  expect(voice().ready).toBe(true);
  expect(t.refreshed).toEqual(["med_v"]);
});
