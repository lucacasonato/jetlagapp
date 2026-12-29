import { readFileSync } from "node:fs";
import type { StreamItem } from "@jetlag/api/realtime";
import type { OutboxRecord } from "@jetlag/client";
import { formatReference } from "@jetlag/i18n/reference";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import {
  awayFor,
  catchUpOf,
  channelsOf,
  compareShown,
  feedItemsOf,
  messageIdOf,
  parseChat,
  type Participant,
  pendingOf,
  problemRef,
  shownMessages,
  systemItemsOf,
  systemLinesOf,
  unreadByChannel,
  unreadTotal,
} from "./feed-model.ts";
import { initialPlayStateOf, type RoomFacts } from "./room-facts.ts";
import {
  type MessageCatalog,
  resolveText,
} from "../../../../../packages/ui/src/context/messages.ts";
import { SYSTEM_EVENT_KEYS } from "../../../../../packages/ui/src/feed/system.ts";
import type { SystemItem } from "../../../../../packages/ui/src/feed/feed.ts";

const ME = "mbr_me";
const ANA = "mbr_ana";
const LEO = "mbr_leo";

let seq = 0;
const at = (minute: number, second = 0) =>
  `2026-12-23T10:${String(minute).padStart(2, "0")}:${
    String(second).padStart(2, "0")
  }Z`;

function item(
  type: string,
  when: string,
  data: Record<string, unknown>,
): StreamItem {
  seq += 1;
  return { seq, at: when, type, view: "full", data } as StreamItem;
}

const text = (t: string) => ({
  kind: "text",
  text: t,
  blocks: [{ t: "p", c: [{ t: "text", v: t }] }],
  mentions: [],
});

const posted = (
  id: string,
  author: string,
  when: string,
  body: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) =>
  item("MessagePosted", when, {
    messageId: id,
    channel: "everyone",
    recipients: null,
    author,
    body,
    replyTo: null,
    softBlockOverridden: null,
    ...extra,
  });

const people = new Map<string, Participant>([
  [ME, { id: ME, name: "Me", teamId: "tem_1", side: "seeker" }],
  [ANA, { id: ANA, name: "Ana", teamId: "tem_1", side: "seeker" }],
  [LEO, { id: LEO, name: "Leo", teamId: "tem_2", side: "hider" }],
]);

const urls = { picture: () => ({}) };
const uploads = { of: () => undefined };

function build(
  items: readonly StreamItem[],
  records: readonly OutboxRecord[] = [],
  more: Partial<Parameters<typeof feedItemsOf>[0]> = {},
) {
  const log = parseChat(items);
  const messages = shownMessages(log, records, ME);
  return feedItemsOf({
    viewer: ME,
    channel: "everyone",
    people,
    log,
    messages,
    urls,
    uploads,
    playing: undefined,
    played: new Set(),
    unreadFrom: undefined,
    extras: [],
    ...more,
  });
}

const record = (
  type: string,
  payload: OutboxRecord["payload"],
  over: Partial<OutboxRecord> = {},
): OutboxRecord => ({
  requestId: "0193a000-0000-7000-8000-00000000000a",
  game: "g1",
  type,
  payload,
  class: "optimistic",
  critical: false,
  cancelable: true,
  order: 1,
  createdAt: at(30),
  basedOnSeq: 0,
  status: "queued",
  attempts: 0,
  ...over,
});

test("a message, its edit, reactions and deletion fold in log order", () => {
  const log = parseChat([
    posted("msg_a", ANA, at(1), text("hello")),
    item("MessageEdited", at(2), {
      messageId: "msg_a",
      author: ANA,
      body: {
        kind: "text",
        text: "hello there",
        blocks: [{ t: "p", c: [{ t: "text", v: "hello there" }] }],
      },
    }),
    item("ReactionAdded", at(3), { messageId: "msg_a", emoji: "🔥", by: LEO }),
    item("ReactionAdded", at(3), { messageId: "msg_a", emoji: "🔥", by: ME }),
    item("ReactionRemoved", at(4), {
      messageId: "msg_a",
      emoji: "🔥",
      by: LEO,
    }),
    posted("msg_b", LEO, at(5), text("bye")),
    item("MessageDeleted", at(6), { messageId: "msg_b", author: LEO }),
  ]);
  const a = log.byId.get("msg_a")!;
  expect(a.body).toMatchObject({ kind: "text", text: "hello there" });
  expect(a.edited).toBe(true);
  expect([...a.reactions]).toEqual([["🔥", [ME]]]);
  expect(log.byId.get("msg_b")!.deleted).toBe(true);
  expect(log.messages.map((m) => m.id)).toEqual(["msg_a", "msg_b"]);
});

test("a message seen twice is one message, and edits after a delete do nothing", () => {
  const log = parseChat([
    posted("msg_a", ANA, at(1), text("one")),
    posted("msg_a", ANA, at(1), text("again")),
    item("MessageDeleted", at(2), { messageId: "msg_a", author: ANA }),
    item("MessageEdited", at(3), {
      messageId: "msg_a",
      author: ANA,
      body: { kind: "text", text: "late", blocks: [] },
    }),
  ]);
  expect(log.messages).toHaveLength(1);
  expect(log.messages[0]!.body).toMatchObject({ text: "one" });
  expect(log.messages[0]!.edited).toBe(false);
});

test("a voice message gets its waveform and who played it", () => {
  const log = parseChat([
    posted("msg_v", ME, at(1), {
      kind: "voice",
      mediaId: "med_1",
      duration: "PT12S",
    }),
    item("MediaReady", at(2), {
      messageId: "msg_v",
      mediaId: "med_1",
      width: null,
      height: null,
      duration: "PT11.8S",
      waveform: [1, 2, 3],
    }),
    item("VoicePlayed", at(3), { messageId: "msg_v", by: ANA, author: ME }),
  ]);
  expect(log.media.get("med_1")?.waveform).toEqual([1, 2, 3]);
  expect(log.byId.get("msg_v")!.playedBy).toEqual([ANA]);
  const [voice] = build([
    posted("msg_v", ME, at(1), {
      kind: "voice",
      mediaId: "med_1",
      duration: "PT12S",
    }),
    item("MediaReady", at(2), {
      messageId: "msg_v",
      mediaId: "med_1",
      width: null,
      height: null,
      duration: "PT11.8S",
      waveform: [1, 2, 3],
    }),
    item("VoicePlayed", at(3), { messageId: "msg_v", by: ANA, author: ME }),
  ]);
  const content = (voice as unknown as {
    content: { kind: string; ready: boolean; playedBy?: unknown[] };
  }).content;
  expect(content.kind).toBe("voice");
  expect(content.ready).toBe(true);
  // The sender is told who listened.
  expect(content.playedBy).toHaveLength(1);
});

test("a queued message is a bubble the log does not have yet", () => {
  const queued = record("PostMessage", {
    channel: "everyone",
    body: { kind: "text", text: "from the train" },
  });
  const list = build([], [queued]);
  expect(list).toHaveLength(1);
  const message = list[0] as {
    id: string;
    own: boolean;
    delivery: { state: string };
  };
  expect(message.id).toBe(messageIdOf(queued.requestId));
  expect(message.own).toBe(true);
  expect(message.delivery.state).toBe("queued");
});

test("the message from the log replaces the queued one with the same key", () => {
  const sent = record("PostMessage", {
    channel: "everyone",
    body: { kind: "text", text: "hi" },
  }, { status: "delivered", receivedAt: at(31) });
  const list = build([
    posted(messageIdOf(sent.requestId), ME, at(31), text("hi")),
  ], [sent]);
  expect(list).toHaveLength(1);
  expect((list[0] as { delivery?: unknown }).delivery).toBeUndefined();
});

test("a refused message stays as a failed bubble with the server's reason", () => {
  const refused = record("PostMessage", {
    channel: "seekers",
    body: { kind: "text", text: "psst" },
  }, {
    status: "rejected",
    problem: { code: "feed.soft_block", params: {} },
  });
  const log = parseChat([]);
  const [message] = shownMessages(log, [refused], ME);
  expect(message!.delivery).toMatchObject({
    state: "failed",
    problem: { key: "error.feed.soft_block" },
  });
  // A code with no message of its own says it was not accepted.
  expect(problemRef("room.full", {})).toEqual({
    key: "feed.delivery.failedDefault",
  });
});

test("a queued reaction is already on the message, and a refused one is not", () => {
  const items = [
    posted("msg_a", ANA, at(1), text("hello")),
    item("ReactionAdded", at(2), { messageId: "msg_a", emoji: "👍", by: LEO }),
  ];
  const on = record("AddReaction", { messageId: "msg_a", emoji: "👍" });
  const [shown] = shownMessages(parseChat(items), [on], ME);
  expect([...shown!.reactions]).toEqual([["👍", [LEO, ME]]]);
  const off = record("AddReaction", { messageId: "msg_a", emoji: "👍" }, {
    status: "rejected",
  });
  const [rolled] = shownMessages(parseChat(items), [off], ME);
  expect([...rolled!.reactions]).toEqual([["👍", [LEO]]]);
});

test("a queued delete or edit changes the viewer's own message only", () => {
  const items = [
    posted("msg_a", ME, at(1), text("mine")),
    posted("msg_b", ANA, at(2), text("hers")),
  ];
  const shown = shownMessages(parseChat(items), [
    record("DeleteMessage", { messageId: "msg_a" }),
    record("DeleteMessage", { messageId: "msg_b" }, { requestId: "x2" }),
    record("EditMessage", { messageId: "msg_b", text: "changed" }, {
      requestId: "x3",
    }),
  ], ME);
  expect(shown.find((m) => m.id === "msg_a")!.deleted).toBe(true);
  expect(shown.find((m) => m.id === "msg_b")!.deleted).toBe(false);
  expect(shown.find((m) => m.id === "msg_b")!.edited).toBe(false);
});

test("the unread line goes before the first unread message", () => {
  const list = build(
    [
      posted("msg_a", ANA, at(1), text("one")),
      posted("msg_b", ANA, at(2), text("two")),
      posted("msg_c", ANA, at(3), text("three")),
    ],
    [],
    { unreadFrom: { id: "msg_b", count: 2 } },
  );
  expect(list.map((i) => i.type)).toEqual([
    "message",
    "unread",
    "message",
    "message",
  ]);
  expect(list[1]).toMatchObject({ count: 2 });
});

test("events of one instant keep the order of the log", () => {
  const lines = systemLinesOf([
    item("RunPlanningStarted", at(1), {}),
    posted("msg_a", ANA, at(1), text("first")),
  ], people);
  const list = build(
    [
      item("RunPlanningStarted", at(1), {}),
      posted("msg_a", ANA, at(1), text("first")),
      item("HidingPeriodEnded", at(1), {}),
      posted("msg_b", LEO, at(1), text("second")),
    ],
    [],
    {
      extras: systemLinesOf([
        item("RunPlanningStarted", at(1), {}),
        posted("msg_a", ANA, at(1), text("first")),
        item("HidingPeriodEnded", at(1), {}),
      ], people).map((line) => line.item),
    },
  );
  expect(lines).toHaveLength(1);
  // Without ranks the lines come after the messages of the same instant.
  expect(list.map((i) => i.type)).toEqual([
    "message",
    "message",
    "system",
    "system",
  ]);
  const ranked = new Map<string, number>();
  const all = [
    item("RunPlanningStarted", at(1), {}),
    posted("msg_a", ANA, at(1), text("first")),
    item("HidingPeriodEnded", at(1), {}),
    posted("msg_b", LEO, at(1), text("second")),
  ];
  const sys = systemLinesOf(all, people);
  for (const line of sys) ranked.set(line.item.id, line.rank);
  const inOrder = build(all, [], {
    extras: sys.map((line) => line.item),
    ranks: ranked,
  });
  expect(inOrder.map((i) => i.type)).toEqual([
    "system",
    "message",
    "system",
    "message",
  ]);
});

test("a reply shows the author and the words it answers", () => {
  const list = build([
    posted("msg_a", ANA, at(1), text("where are you?")),
    posted("msg_b", ME, at(2), text("near the port"), { replyTo: "msg_a" }),
  ]);
  const reply = list[1] as { replyTo?: { author: unknown; excerpt: unknown } };
  expect(reply.replyTo?.author).toEqual({ userText: "Ana" });
  expect(reply.replyTo?.excerpt).toEqual({ userText: "where are you?" });
});

test("system lines come from the public events, once", () => {
  const lines = systemItemsOf([
    item("RunPlanningStarted", at(0), {}),
    item("HidingPeriodEnded", at(5), {}),
    item("HidingPeriodEnded", at(5), {}),
    item("GamePaused", at(6), {}),
    item("QuestionAsked", at(7), {}),
  ], people);
  expect(lines.map((l) => l.event)).toEqual([
    "runStarted",
    "hidingEnded",
    "paused",
  ]);
});

test("the catch-up card counts what happened in the window, not the viewer's own", () => {
  const items = [
    posted("msg_before", ANA, at(1), text("before")),
    posted("msg_a", ANA, at(5), text("while away")),
    posted("msg_b", ME, at(6), text("mine")),
    posted("msg_c", LEO, at(7), text("again")),
    item("QuestionAnswered", at(8), { questionId: "q1" }),
    item("HidingPeriodEnded", at(9), {}),
    posted("msg_after", ANA, at(20), text("after")),
  ];
  const feed = build(items);
  const card = catchUpOf(
    {
      from: Temporal.Instant.from(at(4)),
      to: Temporal.Instant.from(at(12)),
    },
    items,
    ME,
    feed,
  );
  const counts = Object.fromEntries(
    (card.counts ?? []).map((c) => [c.kind, c]),
  );
  expect(counts["messages"]).toMatchObject({ count: 2, targetId: "msg_a" });
  expect(counts["questions"]).toMatchObject({ count: 1 });
  expect(counts["other"]).toMatchObject({ count: 1 });
  expect(counts["curses"]).toMatchObject({ count: 0 });
  expect(card.away?.total({ unit: "minutes" })).toBe(8);
  expect(card.variant).toBe("catchUp");
});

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

test("a team of more than one has its own channel, a team of one has none", () => {
  const state = initialPlayStateOf(facts);
  expect(channelsOf(state, ME, "seeker").map((c) => c.id)).toEqual([
    "everyone",
    "team:tem_1",
  ]);
  expect(channelsOf(state, LEO, "hider").map((c) => c.id)).toEqual([
    "everyone",
  ]);
  const spectator = channelsOf(state, "mbr_nobody", "spectator");
  expect(spectator).toEqual([{
    id: "everyone",
    kind: "everyone",
    canPost: false,
  }]);
});

test("unread counts what others wrote after the read marker", () => {
  const base = initialPlayStateOf(facts);
  const message = (
    id: string,
    n: number,
    author: string,
    channel = "everyone",
  ) => ({
    id,
    channel,
    author,
    at: Temporal.Instant.from(at(n)),
    n,
    kind: "text" as const,
    recipients: null,
    deleted: false,
    reactions: {},
    played: [],
    mediaIds: [],
  });
  const state = {
    ...base,
    feed: {
      ...base.feed,
      count: 4,
      messages: {
        m1: message("m1", 1, ANA),
        m2: message("m2", 2, ME),
        m3: message("m3", 3, LEO),
        m4: message("m4", 4, ANA, "team:tem_1"),
      },
      reads: { [ME]: { everyone: 1 } },
    },
  } as unknown as typeof base;
  const unread = unreadByChannel(state, ME);
  expect(unread.get("everyone")).toEqual({ first: "m3", count: 1 });
  expect(unread.get("team:tem_1")).toEqual({ first: "m4", count: 1 });
  expect(unreadTotal(state, ME)).toBe(2);
});

test("what this device has shown the viewer counts as read before the server knows", () => {
  const base = initialPlayStateOf(facts);
  const message = (id: string, n: number) => ({
    id,
    channel: "everyone",
    author: ANA,
    at: Temporal.Instant.from(at(n)),
    n,
    kind: "text" as const,
    recipients: null,
    deleted: false,
    reactions: {},
    played: [],
    mediaIds: [],
  });
  const state = {
    ...base,
    feed: {
      ...base.feed,
      count: 3,
      messages: {
        m1: message("m1", 1),
        m2: message("m2", 2),
        m3: message("m3", 3),
      },
      reads: { [ME]: { everyone: 1 } },
    },
  } as unknown as typeof base;
  const of = (seen?: Map<string, number>) =>
    unreadByChannel(state, ME, seen).get("everyone");
  expect(of()).toEqual({ first: "m2", count: 2 });
  expect(of(new Map([["everyone", 2]]))).toEqual({ first: "m3", count: 1 });
  // The server's marker wins when it is ahead.
  expect(of(new Map([["everyone", 0]]))).toEqual({ first: "m2", count: 2 });
  expect(of(new Map([["everyone", 3]]))).toBeUndefined();
});

test("the outbox lists a queued message with its channel and may drop it", () => {
  const queued = record("PostMessage", {
    channel: "everyone",
    body: { kind: "text", text: "x" },
  });
  const entry = pendingOf(
    queued,
    () => ({ key: "game.feed.channel.everyone" }),
    Temporal.Instant.from(at(31)),
  );
  expect(entry).toMatchObject({
    kind: "chat",
    state: "queued",
    discardable: true,
    summary: { key: "game.outbox.item.post" },
  });
  const voice = pendingOf(
    record("PostMessage", {
      channel: "everyone",
      body: {
        kind: "voice",
        file: { id: "l", kind: "audio" },
        duration: "PT3S",
      },
    }),
    () => ({ key: "game.feed.channel.everyone" }),
    Temporal.Instant.from(at(31)),
  );
  expect(voice.kind).toBe("voice");
});

test("the catch-up card leaves out messages when the line already counts them", () => {
  const items = [
    posted("msg_a", ANA, at(5), text("while away")),
    item("QuestionAnswered", at(6), { questionId: "q1" }),
  ];
  const window = {
    from: Temporal.Instant.from(at(4)),
    to: Temporal.Instant.from(at(12)),
  };
  const card = catchUpOf(window, items, ME, build(items), true);
  const counts = Object.fromEntries(
    (card.counts ?? []).map((c) => [c.kind, c.count]),
  );
  expect(counts).toMatchObject({ messages: 0, questions: 1 });
});

test("the new-messages line says how long the viewer was away", () => {
  const list = build(
    [posted("msg_a", ANA, at(5), text("one"))],
    [],
    {
      unreadFrom: {
        id: "msg_a",
        count: 1,
        away: awayFor(
          Temporal.Instant.from(at(2)),
          Temporal.Instant.from(at(7)),
        ),
      },
    },
  );
  expect(list[0]).toMatchObject({ type: "unread", count: 1 });
  expect((list[0] as { away: Temporal.Duration }).away.total("minutes"))
    .toBe(5);
  // Seconds do not show, and a short gap is at least a minute.
  expect(
    awayFor(Temporal.Instant.from(at(2, 0)), Temporal.Instant.from(at(2, 20)))
      .total("minutes"),
  ).toBe(1);
});

test("an outbox row holds what the message says", () => {
  const entry = pendingOf(
    record("PostMessage", {
      channel: "everyone",
      body: { kind: "text", text: "**Left** at the corner" },
    }),
    () => ({ key: "game.feed.channel.everyone" }),
    Temporal.Instant.from(at(31)),
  );
  // As words, without the markup.
  expect(entry.preview).toEqual({ userText: "Left at the corner" });
  const photo = pendingOf(
    record("PostMessage", {
      channel: "everyone",
      body: { kind: "media", files: [{ id: "a", kind: "image" }] },
    }),
    () => ({ key: "game.feed.channel.everyone" }),
    Temporal.Instant.from(at(31)),
  );
  expect(photo.preview).toEqual({ key: "game.feed.reply.media" });
});

// -- pending messages at the bottom -------------------------------------------

const post = (
  n: number,
  words: string,
  over: Partial<OutboxRecord> = {},
): OutboxRecord =>
  record("PostMessage", {
    channel: "everyone",
    body: { kind: "text", text: words },
  }, {
    requestId: `0193a000-0000-7000-8000-00000000000${n}`,
    order: n,
    ...over,
  });

const ids = (list: readonly { id: string }[]) => list.map((i) => i.id);

test("queued, sending and failed messages stay below every message of the log", () => {
  // Written at 10:30, before Ana's and Leo's messages arrived.
  const queued = post(1, "first", { createdAt: at(30) });
  const sending = post(2, "second", { createdAt: at(31), status: "sending" });
  const failed = post(3, "third", {
    createdAt: at(32),
    status: "rejected",
    problem: { code: "feed.upload_failed", params: {} },
  });
  const list = build([
    posted("msg_ana", ANA, at(40), text("later")),
    posted("msg_leo", LEO, at(41), text("later still")),
  ], [failed, queued, sending]);
  expect(ids(list)).toEqual([
    "msg_ana",
    "msg_leo",
    messageIdOf(queued.requestId),
    messageIdOf(sending.requestId),
    messageIdOf(failed.requestId),
  ]);
});

test("pending messages keep the order they were written in, not their clock", () => {
  // The device clock moved back between the two: the outbox order wins.
  const a = post(1, "a", { createdAt: at(35) });
  const b = post(2, "b", { createdAt: at(20) });
  expect(ids(build([], [b, a]))).toEqual([
    messageIdOf(a.requestId),
    messageIdOf(b.requestId),
  ]);
});

test("a confirmed message stays where it was", () => {
  const a = post(1, "a", { createdAt: at(30) });
  const b = post(2, "b", { createdAt: at(31) });
  const log = [posted("msg_ana", ANA, at(40), text("later"))];
  const before = ids(build(log, [a, b]));
  // The server took `a` after Ana's message, and `b` is still queued.
  const confirmed = { ...a, status: "delivered" as const, receivedAt: at(42) };
  const after = ids(build([
    ...log,
    posted(messageIdOf(a.requestId), ME, at(42), text("a")),
  ], [confirmed, b]));
  expect(after).toEqual(before);
  // Delivered but not in the log yet: still in its place.
  expect(ids(build(log, [confirmed, b]))).toEqual(before);
});

test("a delivered message whose events came in, and that the list has left out, is not a send on its way", () => {
  const a = post(1, "a", { createdAt: at(30) });
  const b = post(2, "b", { createdAt: at(31) });
  const history = [posted("msg_ana", ANA, at(40), text("later"))];
  // The server has it, and this device has applied its events, yet the list
  // does not hold it (the device's history starts after it): it does not come
  // back at the bottom, out of its order.
  const old = {
    ...a,
    status: "delivered" as const,
    receivedAt: at(42),
    confirmed: true,
  };
  expect(ids(build(history, [old, b]))).toEqual([
    "msg_ana",
    messageIdOf(b.requestId),
  ]);
});

test("pending messages go after the lines and cards of the feed too", () => {
  const a = post(1, "a", { createdAt: at(30) });
  const list = build([], [a], {
    extras: [{
      type: "system",
      id: "sys_1",
      at: Temporal.Instant.from(at(45)),
      text: { key: "game.feed.system.paused" },
    } as never],
  });
  expect(ids(list)).toEqual(["sys_1", messageIdOf(a.requestId)]);
});

test("compareShown puts the log by time first, then the queue by order", () => {
  const t = (m: number) => Temporal.Instant.from(at(m));
  const sorted = [
    { id: "q2", at: t(1), queuedOrder: 2 },
    { id: "l2", at: t(9) },
    { id: "q1", at: t(50), queuedOrder: 1 },
    { id: "l1", at: t(5) },
  ].sort(compareShown);
  expect(ids(sorted)).toEqual(["l1", "l2", "q1", "q2"]);
});

// -- the sender's own files from the device ------------------------------------

test("a queued voice message plays from the device", () => {
  const queued = record("PostMessage", {
    channel: "everyone",
    body: {
      kind: "voice",
      file: { id: "local-voice", kind: "audio" },
      duration: "PT4S",
    },
  });
  const local = (id: string) =>
    id === "local-voice" ? "blob:local/voice" : undefined;
  const [voice] = build([], [queued], {
    urls: {
      picture: (id: string) => {
        const src = local(id);
        return src === undefined ? {} : { src };
      },
      download: local,
    },
  });
  const content = (voice as unknown as {
    content: { kind: string; ready: boolean; src: string };
  }).content;
  expect(content.kind).toBe("voice");
  expect(content.ready).toBe(true);
  // The player asks for `src` and gets the local file.
  expect(content.src).toBe("local-voice");
  // Without a local address it waits, as before.
  const [waiting] = build([], [queued]);
  expect((waiting as unknown as { content: { ready: boolean } }).content.ready)
    .toBe(false);
});

test("a queued photo shows from the device", () => {
  const queued = record("PostMessage", {
    channel: "everyone",
    body: { kind: "media", files: [{ id: "local-photo", kind: "image" }] },
  });
  const [photo] = build([], [queued], {
    urls: {
      picture: (id) => id === "local-photo" ? { src: "blob:local/photo" } : {},
    },
  });
  const content = (photo as unknown as {
    content: { items: { src?: string; upload?: unknown }[] };
  }).content;
  expect(content.items[0]?.src).toBe("blob:local/photo");
  expect(content.items[0]?.upload).toEqual({ state: "waiting" });
  // Offline it says so: it goes out when the connection is back.
  const [offline] = build([], [queued], {
    urls: { picture: () => ({}) },
    offline: true,
  });
  expect(
    (offline as unknown as {
      content: { items: { upload?: unknown }[] };
    }).content.items[0]?.upload,
  ).toEqual({ state: "waiting", offline: true });
});

// -- a picture the server has not finished -------------------------------------

type ThumbView = {
  src?: string;
  placeholder?: string;
  preview?: boolean;
  upload?: { state: string };
};

function sent(
  urls: Parameters<typeof build>[2] extends infer M
    ? M extends { urls?: infer U } ? U : never
    : never,
  extra: Parameters<typeof build>[0] = [],
): ThumbView {
  const [photo] = build(
    [
      posted("msg_p", ANA, at(1), {
        kind: "media",
        items: [{ mediaId: "med_1", kind: "image" }],
        caption: null,
      }),
      ...extra,
    ],
    [],
    { urls },
  );
  return (photo as unknown as { content: { items: ThumbView[] } }).content
    .items[0]!;
}

test("a picture the worker has not finished shows its preview, blurred, with a processing badge", () => {
  const thumb = sent({
    picture: () => ({ src: "blob:preview", preview: true }),
    health: () => "processing",
  });
  expect(thumb.src).toBe("blob:preview");
  expect(thumb.preview).toBe(true);
  expect(thumb.upload).toEqual({ state: "processing" });
});

test("before anything is known a picture is processing too, and once ready it is none", () => {
  expect(sent({ picture: () => ({}) }).upload).toEqual({
    state: "processing",
  });
  expect(
    sent({ picture: () => ({ src: "blob:a" }), health: () => "ready" }).upload,
  ).toBeUndefined();
  // The feed's own word that the worker is done ends the wait, even before
  // the address list is asked again.
  const done = sent(
    { picture: () => ({ src: "blob:a" }), health: () => "processing" },
    [
      item("MediaReady", at(2), {
        messageId: "msg_p",
        mediaId: "med_1",
        width: 4000,
        height: 3000,
        duration: null,
        waveform: null,
      }),
    ],
  );
  expect(done.upload).toBeUndefined();
});

test("a picture the server refused or left processing too long is failed, with the preview behind", () => {
  const thumb = sent({
    picture: () => ({ placeholder: "blob:preview", preview: true }),
    health: () => "failed",
  });
  expect(thumb.upload).toEqual({ state: "failed" });
  expect(thumb.placeholder).toBe("blob:preview");
});

// The system lines are rendered the way the app does it: the provider's
// `resolveText` over the catalog source. A player's name travels as user text
// and must come out as the name.
const feedMessages = JSON.parse(
  readFileSync(
    new URL("../../../../../messages/en/feed.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;
const renderCatalog: MessageCatalog = {
  text: (r, c) =>
    formatReference(feedMessages[r.key]!, { ...r.params }, c) as never,
  parts: (r, c) =>
    [{
      type: "text",
      value: formatReference(feedMessages[r.key]!, { ...r.params }, c),
    }] as never,
};
const renderContext = { locale: "en", bidiIsolation: "none" as const };

function rendered(line: { item: SystemItem }): string {
  const key = SYSTEM_EVENT_KEYS[line.item.event];
  return resolveText(
    renderCatalog,
    {
      key,
      ...(line.item.params === undefined ? {} : { params: line.item.params }),
    },
    renderContext,
  );
}

test("a system line that names a player says the name, never an object", () => {
  const paused = {
    ...item("GamePaused", at(5), { pauseId: "pause-1" }),
    actor: ANA,
  } as StreamItem;
  const resumed = {
    ...item("GameResumed", at(6), { pauseId: "pause-1" }),
    actor: LEO,
  } as StreamItem;
  const lines = systemLinesOf([paused, resumed], people);
  expect(lines.map(rendered)).toEqual(["Paused by Ana.", "Resumed by Leo."]);
});

test("a pause by someone the viewer has no name for says someone", () => {
  const paused = {
    ...item("GamePaused", at(5), { pauseId: "pause-1" }),
    actor: "mbr_unknown",
  } as StreamItem;
  const [line] = systemLinesOf([paused], people);
  expect(rendered(line!)).toBe("Paused by someone.");
});
