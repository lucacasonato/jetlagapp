import { beforeAll, expect, test } from "vitest";
import sample from "../../../tools/i18n/fixtures/sample.en.json" with {
  type: "json",
};
import * as compiled from "../../../tools/i18n/fixtures/sample.generated.ts";
import { exportName } from "../../../tools/i18n/src/compile.ts";
import { Catalog, messageFunctionName } from "./catalog.ts";
import type { FormatContext, MsgRef } from "./types.ts";

const keys = Object.keys(sample);
const ctx: FormatContext = { locale: "en", units: "metric" };

let catalog: Catalog;
beforeAll(() => {
  catalog = new Catalog([compiled], keys);
});

test("function names match the compiler", () => {
  for (const key of [...keys, "1.starts.with.digit", "a-b.c d"]) {
    expect(messageFunctionName(key)).toBe(exportName(key));
  }
});

test("indexes every key of the module", () => {
  expect([...catalog.keys()].sort()).toEqual([...keys].sort());
  expect(catalog.has("test.plain")).toBe(true);
  expect(catalog.has("test.nope")).toBe(false);
});

test("resolves text with parameters", () => {
  const ref: MsgRef = { key: "test.answer", params: { answer: "yes" } };
  expect(catalog.text(ref, ctx)).toBe(
    compiled.test_answer({ answer: "yes" }, ctx),
  );
});

test("a param that is a message reference is looked up, at any depth", () => {
  const plain = catalog.text({ key: "test.plain" }, ctx);
  const ref: MsgRef = {
    key: "test.answer",
    params: { answer: { key: "test.plain" } },
  };
  expect(catalog.text(ref, ctx)).toBe(
    compiled.test_answer({ answer: plain }, ctx),
  );
  expect(catalog.text(ref, ctx)).not.toContain("[object Object]");
  const nested: MsgRef = {
    key: "test.answer",
    params: {
      answer: { key: "test.answer", params: { answer: { key: "test.plain" } } },
    },
  };
  expect(catalog.text(nested, ctx)).toBe(
    compiled.test_answer({
      answer: compiled.test_answer({ answer: plain }, ctx),
    }, ctx),
  );
});

test("resolves parts for messages with markup", () => {
  const parts = catalog.parts(
    { key: "test.summary", params: { answer: "yes" } },
    ctx,
  );
  expect(parts.some((p) => p.type === "markup" && p.name === "b")).toBe(true);
});

test("a message without markup has one text part", () => {
  expect(catalog.parts({ key: "test.plain" }, ctx)).toEqual([
    { type: "text", value: "Hello there." },
  ]);
});

test("a missing key gives the fallback and reports", () => {
  const errors: unknown[] = [];
  const text = catalog.text({ key: "test.nope" }, {
    ...ctx,
    onError: (e) => errors.push(e),
  });
  expect(text).toBe("{test.nope}");
  expect(errors).toHaveLength(1);
});
