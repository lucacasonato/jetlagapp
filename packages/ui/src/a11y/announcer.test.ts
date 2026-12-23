import { expect, test } from "vitest";
import { createAnnouncer, type Politeness } from "./announcer.ts";
import { userText } from "../msg.ts";

function make(keep?: number) {
  const spoken: [string, Politeness][] = [];
  const announcer = createAnnouncer({
    resolve: (content) =>
      typeof content === "object" && "userText" in content
        ? content.userText
        : String(content),
    onAnnounce: (text, politeness) => spoken.push([text, politeness]),
    ...(keep === undefined ? {} : { keep }),
  });
  return { announcer, spoken };
}

test("a message goes to the polite region by default", () => {
  const { announcer, spoken } = make();
  expect(announcer.announce(userText("Two minutes left"))).toBe(true);
  expect(announcer.items("polite").map((i) => i.text)).toEqual([
    "Two minutes left",
  ]);
  expect(announcer.items("assertive")).toEqual([]);
  expect(spoken).toEqual([["Two minutes left", "polite"]]);
});

test("an assertive message goes to the assertive region", () => {
  const { announcer } = make();
  announcer.announce(userText("Overdue"), { politeness: "assertive" });
  expect(announcer.items("assertive").map((i) => i.text)).toEqual(["Overdue"]);
});

test("a message with a `once` key is posted only the first time", () => {
  const { announcer, spoken } = make();
  expect(announcer.announce(userText("30 s"), { once: "q-30" })).toBe(true);
  expect(announcer.announce(userText("30 s"), { once: "q-30" })).toBe(false);
  expect(announcer.announce(userText("expired"), { once: "q-0" })).toBe(true);
  expect(spoken).toHaveLength(2);
});

test("reset lets a `once` key post again", () => {
  const { announcer } = make();
  announcer.announce(userText("a"), { once: "k" });
  announcer.reset("k");
  expect(announcer.announce(userText("a"), { once: "k" })).toBe(true);
  announcer.reset();
  expect(announcer.announce(userText("a"), { once: "k" })).toBe(true);
});

test("the same text posted twice is two entries, so it is announced twice", () => {
  const { announcer } = make();
  announcer.announce(userText("Overdue"));
  announcer.announce(userText("Overdue"));
  const items = announcer.items("polite");
  expect(items).toHaveLength(2);
  expect(items[0]!.id).not.toBe(items[1]!.id);
});

test("a region keeps only the last messages", () => {
  const { announcer } = make(2);
  for (const text of ["a", "b", "c"]) announcer.announce(userText(text));
  expect(announcer.items("polite").map((i) => i.text)).toEqual(["b", "c"]);
});

test("empty text is not posted", () => {
  const { announcer, spoken } = make();
  expect(announcer.announce(userText(""))).toBe(false);
  expect(spoken).toEqual([]);
});

test("listeners are told about every change until they unsubscribe", () => {
  const { announcer } = make();
  let calls = 0;
  const stop = announcer.subscribe(() => calls++);
  announcer.announce(userText("a"));
  announcer.announce(userText("b"));
  stop();
  announcer.announce(userText("c"));
  expect(calls).toBe(2);
});
