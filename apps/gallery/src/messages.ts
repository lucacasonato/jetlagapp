import { Catalog, type CatalogModule } from "@jetlag/i18n";
import type { GalleryLocale } from "./globals.ts";

// The gallery's message catalogs. `pnpm messages` compiles `messages/en` and
// the fixture catalog into `src/generated/` (never committed): the source
// locale and the pseudo-locales `en-XA` and `ar-XB` (05 §15.8). The gallery
// needs no list of areas, so a new catalog file is picked up on the next
// build.

const messageModules = import.meta.glob<CatalogModule>(
  "./generated/messages/*/*.ts",
  { eager: true },
);
const fixtureModules = import.meta.glob<CatalogModule>(
  "./generated/fixture-messages/*/*.ts",
  { eager: true },
);
// Game content (question and card texts) from `content/en`.
const contentModules = import.meta.glob<CatalogModule>(
  "./generated/content-messages/*/*.ts",
  { eager: true },
);

// Keys come from the source catalogs. A compiled module has no key list.
const sources = import.meta.glob<Record<string, unknown>>(
  [
    "../../../messages/en/*.json",
    "../../../packages/fixtures/messages/en/*.json",
    "../../../content/en/*.json",
    "!**/_*.json",
  ],
  { eager: true, import: "default" },
);

const KEYS = Object.values(sources).flatMap((source) =>
  Object.keys(source).filter((key) => key !== "$schema")
);

/** Compiled modules of one locale, by its directory name. */
function modulesOf(
  all: Record<string, CatalogModule>,
  locale: string,
): CatalogModule[] {
  return Object.entries(all)
    .filter(([path]) => path.split("/").at(-2) === locale)
    .map(([, module]) => module);
}

const catalogs = new Map<string, Catalog>();

/** The catalog a gallery locale shows. Locales without translations show `en`. */
export function catalogFor(locale: GalleryLocale): Catalog {
  const source = locale === "en-XA" || locale === "ar-XB" ? locale : "en";
  let catalog = catalogs.get(source);
  if (catalog === undefined) {
    catalog = new Catalog(
      [
        ...modulesOf(messageModules, source),
        ...modulesOf(fixtureModules, source),
        ...modulesOf(contentModules, source),
      ],
      KEYS,
    );
    catalogs.set(source, catalog);
  }
  return catalog;
}
