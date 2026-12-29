import { getContext, setContext } from "svelte";
import type { FormatContext, Msg, MsgParts, MsgRef } from "@jetlag/i18n";
import { isMsgRef, isUserText, type TextContent } from "../msg.ts";
import type { Direction } from "./theme.ts";

// The messages provider (04 §4.7). Components get resolved text from here:
// a `MsgRef` is looked up in the catalog of the current locale, so text
// follows the locale without the component knowing a key.

/** What the provider needs from the compiled catalog (`Catalog` fits). */
export interface MessageCatalog {
  text(ref: MsgRef, c: FormatContext): Msg;
  parts(ref: MsgRef, c: FormatContext): MsgParts;
}

/**
 * Catalog keys for the default texts of built-in component parts (04 §4.7).
 * The provider resolves each one, so a component never names a key itself.
 * Add an entry here when a component needs a default label.
 */
export const UI_MESSAGE_KEYS = {
  /** Display, feedback and containers (DS-04b). */
  close: "common.action.close",
  dismiss: "common.action.dismiss",
  remove: "common.action.remove",
  retry: "common.action.retry",
  details: "common.action.details",
  why: "common.action.why",
  moreActions: "common.action.moreActions",
  expandSheet: "a11y.sheet.expand",
  collapseSheet: "a11y.sheet.collapse",
  hidePanel: "a11y.sheet.hidePanel",
  showPanel: "a11y.sheet.showPanel",
  breadcrumbs: "a11y.breadcrumbs.label",
  notifications: "a11y.toast.region",
  /** Navigation host components (DS-05). */
  back: "common.action.back",
  mainNavigation: "a11y.nav.main",
  newActivity: "a11y.nav.badgeDot",
  /** Announced for an element that is busy. */
  loading: "common.state.loading",
} as const;

export type UiMessageName = keyof typeof UI_MESSAGE_KEYS;

/** The default texts, resolved for the current locale. */
export type UiMessages = { readonly [K in UiMessageName]: Msg };

export interface MessagesContext {
  readonly catalog: MessageCatalog;
  readonly locale: string;
  readonly dir: Direction;
  /** The format context messages are resolved with: locale, units, zone. */
  readonly formatContext: FormatContext;
  readonly ui: UiMessages;
  /** Plain text of a text prop. User text is returned as written. */
  resolve(text: TextContent): string;
  /** Parts of a message, for text that has markup. */
  resolveParts(text: Msg | MsgRef): MsgParts;
}

const KEY = Symbol("jetlag.messages");

export function setMessagesContext(value: MessagesContext): void {
  setContext(KEY, value);
}

/** The messages context, or `undefined` outside a provider. */
export function getOptionalMessagesContext(): MessagesContext | undefined {
  return getContext<MessagesContext | undefined>(KEY);
}

export function getMessagesContext(): MessagesContext {
  const value = getContext<MessagesContext | undefined>(KEY);
  if (value === undefined) {
    throw new Error(
      "No messages context: wrap the component in a UiMessagesProvider.",
    );
  }
  return value;
}

/**
 * The parameters of a message, as the formatter takes them. A parameter may be
 * user text (a player's name) or another message reference ("someone"): both
 * are resolved here, once, so every message that carries one is covered and a
 * formatter never sees an object.
 */
function plainParams(
  catalog: MessageCatalog,
  ref: MsgRef,
  c: FormatContext,
): MsgRef {
  if (ref.params === undefined) return ref;
  const params = Object.fromEntries(
    Object.entries(ref.params).map(([name, value]) => {
      if (typeof value === "object" && value !== null) {
        if ("userText" in value) {
          return [name, (value as { userText: string }).userText];
        }
        if ("key" in value) {
          return [
            name,
            catalog.text(plainParams(catalog, value as MsgRef, c), c),
          ];
        }
      }
      return [name, value];
    }),
  );
  return { ...ref, params };
}

/** Resolves a text prop against a catalog. */
export function resolveText(
  catalog: MessageCatalog,
  text: TextContent,
  c: FormatContext,
): string {
  if (isUserText(text)) return text.userText;
  if (isMsgRef(text)) return catalog.text(plainParams(catalog, text, c), c);
  return text;
}

export function resolveParts(
  catalog: MessageCatalog,
  text: Msg | MsgRef,
  c: FormatContext,
): MsgParts {
  if (isMsgRef(text)) return catalog.parts(plainParams(catalog, text, c), c);
  return [{ type: "text", value: text }];
}

/** Resolves every default text in `UI_MESSAGE_KEYS`. */
export function resolveUiMessages(
  catalog: MessageCatalog,
  c: FormatContext,
): UiMessages {
  const entries = Object.entries(UI_MESSAGE_KEYS).map((
    [name, key],
  ) => [name, catalog.text({ key }, c)]);
  return Object.fromEntries(entries) as UiMessages;
}
