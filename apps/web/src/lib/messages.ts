// The app's message catalog (05 §15). `pnpm messages` compiles `messages/en`
// into `src/generated/` (never committed). The compiled modules hold no key
// list, so the keys come from the source catalogs, as in the gallery.
import { Catalog, type CatalogModule } from "@jetlag/i18n";

// Server-rendered texts (email, push) and native strings never reach the page.
const compiled = import.meta.glob<CatalogModule>(
  ["../generated/messages/en/*.ts", "!**/{email,push,native}.ts"],
  { eager: true },
);

// Game content (question and card texts) from `content/en`, and the rule
// chapters from `content/en/rules`.
const content = import.meta.glob<CatalogModule>(
  [
    "../generated/content-messages/en/*.ts",
    "../generated/rules-messages/en/*.ts",
  ],
  { eager: true },
);

const sources = import.meta.glob<Record<string, unknown>>(
  [
    "../../../../messages/en/*.json",
    "../../../../content/en/*.json",
    "../../../../content/en/rules/*.json",
    "!**/_*.json",
    "!**/{email,push,native}.json",
  ],
  { eager: true, import: "default" },
);

const KEYS = Object.values(sources).flatMap((source) =>
  Object.keys(source).filter((key) => key !== "$schema")
);

/** The locales with a catalog. Others fall back to the first. */
export const LOCALES = ["en"] as const;

export const catalog = new Catalog(
  [...Object.values(compiled), ...Object.values(content)],
  KEYS,
);

/** The locale to show: the browser's language if there is a catalog for it. */
export function pickLocale(languages: readonly string[]): string {
  for (const language of languages) {
    const base = language.split("-")[0];
    const found = LOCALES.find((locale) => locale === base);
    if (found !== undefined) return found;
  }
  return LOCALES[0];
}
