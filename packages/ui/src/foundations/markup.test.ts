import { expect, test } from "vitest";
import type { MsgParts } from "@jetlag/i18n";
import { markupTree } from "./markup.ts";

const text = (value: string) => ({ type: "text", value }) as const;
const open = (name: string) =>
  ({ type: "markup", kind: "open", name }) as const;
const close = (name: string) =>
  ({ type: "markup", kind: "close", name }) as const;

test("plain text is one text node", () => {
  expect(markupTree([text("a")])).toEqual([{ type: "text", value: "a" }]);
});

test("open and close nest", () => {
  const parts: MsgParts = [
    text("a "),
    open("b"),
    text("b"),
    open("i"),
    text("c"),
    close("i"),
    close("b"),
    text(" d"),
  ];
  const tree = markupTree(parts);
  expect(tree).toHaveLength(3);
  const bold = tree[1]!;
  expect(bold).toMatchObject({ type: "markup", name: "b" });
  if (bold.type === "markup") {
    expect(bold.children[1]).toMatchObject({ type: "markup", name: "i" });
  }
});

test("a standalone placeholder is a leaf", () => {
  const tree = markupTree([
    { type: "markup", kind: "standalone", name: "unit", options: { a: 1 } },
  ]);
  expect(tree).toEqual([
    { type: "markup", name: "unit", options: { a: 1 }, children: [] },
  ]);
});

test("a close with no open is ignored, an open never closed ends with the message", () => {
  expect(markupTree([close("b"), text("a")])).toEqual([
    { type: "text", value: "a" },
  ]);
  const tree = markupTree([open("b"), text("a")]);
  expect(tree).toEqual([
    {
      type: "markup",
      name: "b",
      options: {},
      children: [{ type: "text", value: "a" }],
    },
  ]);
});

test("closing an outer tag closes the tags left open inside it", () => {
  const tree = markupTree([open("b"), open("i"), text("a"), close("b")]);
  expect(tree).toHaveLength(1);
  const bold = tree[0]!;
  if (bold.type === "markup") {
    expect(bold.children[0]).toMatchObject({ type: "markup", name: "i" });
  }
});
