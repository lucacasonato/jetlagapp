import { expect, test } from "vitest";
import { deliveryView } from "./delivery.ts";
import { isSingleEmoji } from "./emoji.ts";
import type { FeedItem } from "./feed.ts";
import { continuesGroup } from "./grouping.ts";
import { orderOutbox, outboxState, type PendingIntent } from "./outbox.ts";
import { blocksText, plainBlocks, safeHref } from "./rich.ts";
import { percent } from "./upload.ts";
import {
  atBottom,
  heightOf,
  openingScroll,
  prependedCount,
  visibleWindow,
} from "./virtual.ts";
import {
  barHeights,
  MIN_BAR,
  nextRate,
  playedBars,
  positionAt,
  progress,
} from "./waveform.ts";

const t0 = Temporal.Instant.from("2026-06-13T07:00:00Z");
const at = (seconds: number) => t0.add({ seconds });
const secs = (n: number) => Temporal.Duration.from({ seconds: n });

test("delivery: sending is quiet for two seconds, then shown", () => {
  const info = { state: "sending", queuedAt: at(0) } as const;
  expect(deliveryView(info, at(1)).kind).toBe("quiet");
  expect(deliveryView(info, at(2))).toEqual({ kind: "sending", urgent: false });
  expect(deliveryView({ ...info, deadline: at(60) }, at(5))).toEqual({
    kind: "sending",
    urgent: true,
  });
});

test("delivery: a queued item is urgent only while a deadline runs", () => {
  expect(deliveryView({ state: "queued" }, at(0)).kind).toBe("queued");
  expect(deliveryView({ state: "queued", deadline: at(60) }, at(0))).toEqual({
    kind: "urgent",
    deadline: at(60),
  });
  expect(deliveryView({ state: "queued", deadline: at(60) }, at(60)).kind).toBe(
    "late",
  );
  expect(deliveryView({ state: "queued", deadline: at(60) }, at(90)).kind).toBe(
    "late",
  );
});

test("delivery: failed stays, delivered shows a check for two seconds", () => {
  expect(deliveryView({ state: "failed" }, at(500)).kind).toBe("failed");
  const done = { state: "delivered", deliveredAt: at(10) } as const;
  expect(deliveryView(done, at(11)).kind).toBe("delivered");
  expect(deliveryView(done, at(12)).kind).toBe("quiet");
  expect(deliveryView({ state: "delivered" }, at(12)).kind).toBe("quiet");
});

const item = (
  id: string,
  over: Partial<PendingIntent> = {},
): PendingIntent => ({
  id,
  kind: "chat",
  summary: { key: "x" },
  queuedAt: at(0),
  attempts: 0,
  state: "queued",
  discardable: true,
  ...over,
});

test("outbox: running deadlines first by deadline, then oldest first, stable", () => {
  const now = at(100);
  const ordered = orderOutbox([
    item("old", { queuedAt: at(10) }),
    item("late", { queuedAt: at(5), deadline: at(50) }),
    item("soon", { queuedAt: at(90), deadline: at(130) }),
    item("later", { queuedAt: at(80), deadline: at(400) }),
    item("new", { queuedAt: at(60) }),
    item("twin", { queuedAt: at(60) }),
  ], now);
  expect(ordered.map((i) => i.id)).toEqual([
    "soon",
    "later",
    "late",
    "old",
    "new",
    "twin",
  ]);
});

test("outbox: the state is the worst of the items", () => {
  expect(outboxState([])).toBe("empty");
  expect(outboxState([item("a")])).toBe("pending");
  expect(outboxState([item("a"), item("b", { state: "sending" })])).toBe(
    "sending",
  );
  expect(
    outboxState([
      item("a", { state: "sending" }),
      item("b", { state: "failed" }),
    ]),
  ).toBe("failed");
});

test("rich text: only http, https and mailto links are kept", () => {
  expect(safeHref("https://example.test/a")).toBe("https://example.test/a");
  expect(safeHref("mailto:a@example.test")).toBe("mailto:a@example.test");
  expect(safeHref("javascript:alert(1)")).toBeUndefined();
  expect(safeHref("data:text/html,x")).toBeUndefined();
  expect(safeHref("//example.test")).toBeUndefined();
  expect(safeHref("not a url")).toBeUndefined();
});

test("rich text: plain text becomes paragraphs with line breaks", () => {
  const blocks = plainBlocks("a\nb\n\nc");
  expect(blocks).toHaveLength(2);
  expect(blocksText(blocks)).toBe("a\nb\nc");
  expect(
    blocksText([{
      t: "ol",
      items: [[{ t: "text", v: "x" }], [{ t: "code", v: "y" }]],
    }]),
  ).toBe("1. x\n2. y");
});

test("emoji: one grapheme with a pictograph or a flag", () => {
  expect(isSingleEmoji("\u{1F44D}")).toBe(true);
  expect(isSingleEmoji("\u{1F468}‍\u{1F469}‍\u{1F467}")).toBe(true);
  expect(isSingleEmoji("\u{1F1E8}\u{1F1ED}")).toBe(true);
  expect(isSingleEmoji("a")).toBe(false);
  expect(isSingleEmoji("\u{1F44D}\u{1F44D}")).toBe(false);
  expect(isSingleEmoji("")).toBe(false);
});

test("upload: percent is whole and clamped, unknown without sizes", () => {
  expect(percent({ state: "uploading", sentBytes: 1, totalBytes: 3 })).toBe(33);
  expect(percent({ state: "uploading", sentBytes: 9, totalBytes: 3 })).toBe(
    100,
  );
  expect(percent({ state: "waiting" })).toBeUndefined();
  expect(percent({ state: "uploading", sentBytes: 0, totalBytes: 0 }))
    .toBeUndefined();
});

test("waveform: bars take the loudest peak, flat without peaks", () => {
  expect(barHeights(null, 3)).toEqual([MIN_BAR, MIN_BAR, MIN_BAR]);
  expect(barHeights([0, 255, 0, 0], 2)).toEqual([1, MIN_BAR]);
  expect(barHeights([128], 4)).toHaveLength(4);
  expect(barHeights([10], 0)).toEqual([]);
});

test("waveform: position, progress and speed", () => {
  expect(progress(secs(21), secs(42))).toBe(0.5);
  expect(progress(secs(99), secs(42))).toBe(1);
  expect(progress(secs(1), secs(0))).toBe(0);
  expect(positionAt(0.5, secs(42)).total("seconds")).toBe(21);
  expect(playedBars(secs(21), secs(42), 48)).toBe(24);
  expect(nextRate(1)).toBe(1.5);
  expect(nextRate(1.5)).toBe(2);
  expect(nextRate(2)).toBe(1);
});

test("virtual: draws the items near the viewport and spaces the rest", () => {
  const keys = Array.from({ length: 100 }, (_, i) => `k${i}`);
  const heights = new Map<string, number>();
  const view = visibleWindow({
    keys,
    heights,
    estimate: 10,
    scrollTop: 500,
    viewport: 100,
    overscan: 50,
  });
  expect(view.start).toBe(45);
  expect(view.end).toBe(65);
  expect(view.before).toBe(450);
  expect(view.after).toBe(350);
  expect(view.total).toBe(1000);
  // Measured heights replace the guess.
  heights.set("k0", 100);
  expect(
    visibleWindow({
      keys,
      heights,
      estimate: 10,
      scrollTop: 0,
      viewport: 20,
      overscan: 0,
    }).end,
  ).toBe(1);
});

test("virtual: an empty list and a position past the end", () => {
  expect(
    visibleWindow({
      keys: [],
      heights: new Map(),
      estimate: 10,
      scrollTop: 0,
      viewport: 100,
      overscan: 0,
    }),
  ).toEqual({
    start: 0,
    end: 0,
    before: 0,
    after: 0,
    total: 0,
  });
  const past = visibleWindow({
    keys: ["a", "b"],
    heights: new Map(),
    estimate: 10,
    scrollTop: 999,
    viewport: 10,
    overscan: 0,
  });
  expect(past.start).toBe(1);
  expect(past.end).toBe(2);
});

test("virtual: prepended items and the bottom", () => {
  expect(prependedCount(["b", "c"], ["a", "b", "c"])).toBe(1);
  expect(prependedCount(["b", "c"], ["b", "c", "d"])).toBe(0);
  expect(prependedCount(["b"], ["x"])).toBe(-1);
  expect(prependedCount([], ["x"])).toBe(0);
  expect(heightOf(["a", "b", "c"], 2, new Map([["a", 5]]), 10)).toBe(15);
  expect(atBottom(900, 100, 1000)).toBe(true);
  expect(atBottom(500, 100, 1000)).toBe(false);
});

test("virtual: the new-messages line opens a quarter of the way down", () => {
  // A long list with a lot after the line: the line is at a quarter.
  expect(openingScroll({ top: 2000, scrollHeight: 3000, viewport: 800 })).toBe(
    1800,
  );
  // Not enough above to put it a quarter down: the top of the list.
  expect(openingScroll({ top: 100, scrollHeight: 3000, viewport: 800 })).toBe(
    0,
  );
});

test("virtual: what follows the line fits in the viewport, so the list opens at the bottom", () => {
  // The line and one message after it, with a lot above.
  expect(openingScroll({ top: 2900, scrollHeight: 3000, viewport: 800 })).toBe(
    2200,
  );
  // Exactly the viewport's worth after the line.
  expect(openingScroll({ top: 2200, scrollHeight: 3000, viewport: 800 })).toBe(
    2200,
  );
  // A list shorter than the viewport does not scroll.
  expect(openingScroll({ top: 100, scrollHeight: 500, viewport: 800 })).toBe(0);
  // One pixel more than fits: the line goes to a quarter.
  expect(openingScroll({ top: 2199, scrollHeight: 3000, viewport: 800 })).toBe(
    1999,
  );
});

const message = (
  id: string,
  author: string,
  seconds: number,
  own = false,
): FeedItem => ({
  type: "message",
  id,
  at: at(seconds),
  author: { id: author, name: { userText: author } as never },
  own,
  content: { kind: "deleted" },
});

test("grouping: the same author within five minutes continues the bubble", () => {
  expect(continuesGroup(undefined, message("a", "x", 0))).toBe(false);
  expect(continuesGroup(message("a", "x", 0), message("b", "x", 60))).toBe(
    true,
  );
  expect(continuesGroup(message("a", "x", 0), message("b", "y", 60))).toBe(
    false,
  );
  expect(continuesGroup(message("a", "x", 0), message("b", "x", 301))).toBe(
    false,
  );
  expect(
    continuesGroup({ type: "unread", id: "u", count: 1 }, message("b", "x", 1)),
  ).toBe(false);
});
