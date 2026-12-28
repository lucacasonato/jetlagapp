import { expect, test } from "vitest";
import catalog from "../messages/en/fixture-feed.json" with { type: "json" };
import { feedMessages, feedReadout } from "./messages-feed.ts";

const plain = Object.values(feedMessages).flatMap((entry) =>
  "key" in entry ? [entry] : Object.values(entry)
);

const one = Temporal.Duration.from({ seconds: 1 });
const readouts = [
  feedReadout.sent(1),
  feedReadout.overridden(1),
  feedReadout.recorded(1),
  feedReadout.discarded(1),
  feedReadout.tooShort(1),
  feedReadout.permissionAsked(1),
  feedReadout.retried(1),
  feedReadout.loaded(1),
  feedReadout.lastAction("reply"),
  feedReadout.haptics(""),
  feedReadout.lastDuration(one),
  feedReadout.playing(one),
  feedReadout.advance(one),
];

test("every feed reference names a message in the catalog", () => {
  const keys = new Set(Object.keys(catalog));
  for (const ref of [...plain, ...readouts]) {
    expect(keys.has(ref.key)).toBe(true);
  }
});

test("every message in the feed catalog has a reference", () => {
  const used = new Set([...plain, ...readouts].map((ref) => ref.key));
  expect(Object.keys(catalog).filter((key) => !used.has(key))).toEqual([]);
});
