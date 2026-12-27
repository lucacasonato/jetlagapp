import type { StreamItem } from "@jetlag/api/realtime";
import type { OutboxRecord } from "@jetlag/client";
import { zTimeZone } from "@jetlag/time";
import { expect, test } from "vitest";
import {
  awayFor,
  catchUpOf,
  channelsOf,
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

const urls = { thumb: () => undefined };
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
