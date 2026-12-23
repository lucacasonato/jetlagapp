// The text types components accept (04 §4.7). A component never takes a raw
// string for text a user sees or hears.

import type { Msg, MsgParam, MsgParts, MsgRef } from "@jetlag/i18n";

export type { Msg, MsgParam, MsgParts, MsgRef };

declare const userTextBrand: unique symbol;

/**
 * Text written by a user (chat, names, map names). It is data, never
 * translated, and is rendered with `dir="auto"` and bidi isolation.
 */
export type UserText = {
  readonly [userTextBrand]: true;
  readonly userText: string;
};

/** Marks a string as user-generated. */
export function userText(text: string): UserText {
  return { userText: text } as UserText;
}

/**
 * Everything a text prop takes: a resolved message, a message key with
 * parameters (resolved by the messages provider, so it follows the locale),
 * or user text.
 */
export type TextContent = Msg | MsgRef | UserText;

export function isUserText(value: TextContent): value is UserText {
  return typeof value === "object" && "userText" in value;
}

export function isMsgRef(value: TextContent): value is MsgRef {
  return typeof value === "object" && "key" in value;
}
