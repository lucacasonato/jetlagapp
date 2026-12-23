// Renders push text on the server from the catalog (05 §7.3, §15.5). One
// renderer serves all three platforms. The text comes from `messages/` in the
// recipient's locale and the room's units and time zone. Arguments are
// whatever the policy took from the projected event; the renderer never sees
// an event.
//
// TODO(I18N-01 build step): call the compiled catalog modules
// (`tools/i18n build`) instead of the reference runtime once the server build
// emits them. The output is the same (05 §11.6).
import { formatReference } from "@jetlag/i18n/reference";
import type { UnitSystem } from "@jetlag/rules";
import type { TimeZoneId } from "@jetlag/time";
import en from "../../../messages/en/push.json" with { type: "json" };
import type { Logger } from "../log.ts";
import { messageKeys, type PushId } from "./messages.ts";

/** The room facts that shape text (V2-2, V2-4). */
export interface RoomContext {
  units?: UnitSystem;
  timeZone?: TimeZoneId;
}

export type MessageArgs = Readonly<Record<string, unknown>>;

export interface PushCatalog {
  /** Source locale first. */
  readonly locales: readonly string[];
  /** The plain text of one message, or `undefined` if the key or an argument is missing. */
  format(
    locale: string,
    key: string,
    args: MessageArgs,
    context: RoomContext,
  ): string | undefined;
}

export const SOURCE_LOCALE = "en";

/** Catalogs from `messages/<locale>/push.json`, formatted with the reference runtime. */
export class JsonPushCatalog implements PushCatalog {
  readonly locales: readonly string[];
  readonly #messages: ReadonlyMap<string, Readonly<Record<string, string>>>;

  constructor(
    catalogs: Readonly<Record<string, Readonly<Record<string, string>>>>,
  ) {
    this.#messages = new Map(Object.entries(catalogs));
    this.locales = [...this.#messages.keys()];
  }

  format(
    locale: string,
    key: string,
    args: MessageArgs,
    context: RoomContext,
  ): string | undefined {
    const source = this.#messages.get(locale)?.[key];
    if (source === undefined) return undefined;
    let failed = false;
    const fail = () => {
      failed = true;
    };
    const text = formatReference(source, { ...args }, {
      locale,
      ...(context.units === undefined ? {} : { units: context.units }),
      ...(context.timeZone === undefined ? {} : { timeZone: context.timeZone }),
      // The text goes to a notification, not into an RTL layout.
      bidiIsolation: "none",
      onError: fail,
    }, fail);
    return failed ? undefined : text;
  }
}

/** The catalogs this build ships. Add a locale by importing its file here. */
export const pushCatalog: PushCatalog = new JsonPushCatalog({ en });

export interface RenderedPush {
  title: string;
  body: string;
}

export interface RenderInput {
  id: PushId;
  /** A locale from `PushRenderer.resolveLocale`. */
  locale: string;
  args?: MessageArgs;
  context?: RoomContext;
  /** The "hide notification details" setting: send the generic text. */
  hideDetails?: boolean;
}

export class PushRenderer {
  readonly #catalog: PushCatalog;
  readonly #logger: Logger | undefined;

  constructor(catalog: PushCatalog = pushCatalog, logger?: Logger) {
    this.#catalog = catalog;
    this.#logger = logger;
  }

  /**
   * The first locale in `preferred` the catalog has, trying the language
   * without the region too (`de-CH`, then `de`). The device's locale comes
   * before the user's (05 §7.3). Falls back to `en`.
   */
  resolveLocale(preferred: readonly string[]): string {
    for (const locale of preferred) {
      const exact = this.#catalog.locales.find((l) =>
        l.toLowerCase() === locale.toLowerCase()
      );
      if (exact !== undefined) return exact;
      const language = locale.split("-")[0]!.toLowerCase();
      const loose = this.#catalog.locales.find((l) =>
        l.toLowerCase() === language
      );
      if (loose !== undefined) return loose;
    }
    return SOURCE_LOCALE;
  }

  /**
   * Title and body. A message that can't be rendered (a missing key or
   * argument) becomes the generic text, so a push is never empty or half-built.
   */
  render(input: RenderInput): RenderedPush {
    const context = input.context ?? {};
    const attempt = (id: PushId, args: MessageArgs) => {
      const keys = messageKeys(id);
      const title = this.#catalog.format(
        input.locale,
        keys.title,
        args,
        context,
      );
      const body = this.#catalog.format(input.locale, keys.body, args, context);
      return title === undefined || body === undefined
        ? undefined
        : { title, body };
    };
    if (!input.hideDetails) {
      const rendered = attempt(input.id, input.args ?? {});
      if (rendered !== undefined) return rendered;
      this.#logger?.warn("push.render_failed", {
        messageId: input.id,
        locale: input.locale,
      });
    }
    const generic = attempt("generic", {});
    // Every locale has it; the catalog test checks.
    if (generic === undefined) {
      throw new Error(`push catalog ${input.locale} has no generic message`);
    }
    return generic;
  }
}
