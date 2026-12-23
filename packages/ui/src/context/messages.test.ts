import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { FormatContext, Msg, MsgRef } from "@jetlag/i18n";
import { userText } from "../msg.ts";
import {
  type MessageCatalog,
  resolveParts,
  resolveText,
  resolveUiMessages,
  UI_MESSAGE_KEYS,
} from "./messages.ts";

const c: FormatContext = { locale: "en" };

const catalog: MessageCatalog = {
  text: (ref: MsgRef) => `[${ref.key}]` as Msg,
  parts: (ref: MsgRef) => [{ type: "text", value: `[${ref.key}]` }],
};

test("a message reference is resolved by the catalog", () => {
  expect(resolveText(catalog, { key: "a.b" }, c)).toBe("[a.b]");
});

test("a resolved message and user text are returned as written", () => {
  expect(resolveText(catalog, "plain" as Msg, c)).toBe("plain");
  expect(resolveText(catalog, userText("Åsa"), c)).toBe("Åsa");
});

test("parts of a resolved message are one text part", () => {
  expect(resolveParts(catalog, "plain" as Msg, c)).toEqual([
    { type: "text", value: "plain" },
  ]);
  expect(resolveParts(catalog, { key: "a.b" }, c)).toEqual([
    { type: "text", value: "[a.b]" },
  ]);
});

test("every built-in default text is resolved from its key", () => {
  const ui = resolveUiMessages(catalog, c);
  for (const [name, key] of Object.entries(UI_MESSAGE_KEYS)) {
    expect((ui as Record<string, string>)[name]).toBe(`[${key}]`);
  }
});

test("every built-in default text key is in the source catalog", () => {
  const common: Record<string, string> = JSON.parse(
    readFileSync(
      new URL("../../../../messages/en/common.json", import.meta.url),
      "utf8",
    ),
  );
  for (const key of Object.values(UI_MESSAGE_KEYS)) {
    expect(common[key], key).toBeTypeOf("string");
  }
});
