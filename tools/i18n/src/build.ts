// Builds compiled catalog modules for the source locale and the pseudo-locales
// into an output directory: `<out>/<locale>/<area>.ts`. Pseudo-locales also
// get `<area>.json`, which helps when debugging. The output is never committed.

import { loadCatalogDir } from "./catalog.ts";
import { CatalogError, compileCatalog } from "./compile.ts";
import { isPseudoLocale, PSEUDO_LOCALES, pseudoCatalog } from "./pseudo.ts";

export interface BuildOptions {
  /** Source catalog directory, such as `messages/en`. */
  readonly dir: string;
  readonly out: string;
  /** Module specifier the compiled modules import the runtime from. */
  readonly runtime: string;
  /** The source locale when `dir` is not named after it, such as `content/en/rules`. */
  readonly sourceLocale?: string;
  /** Locales to build: the source locale and pseudo-locales. */
  readonly locales?: readonly string[];
}

/** Writes the modules and returns the paths written. */
export async function buildCatalogs(options: BuildOptions): Promise<string[]> {
  const catalog = await loadCatalogDir(options.dir);
  const source = options.sourceLocale ?? catalog.locale;
  const locales = options.locales ?? [source, ...PSEUDO_LOCALES];
  const written: string[] = [];
  const byFile = new Map<string, Record<string, unknown>>();
  for (const entry of catalog.entries) {
    let messages = byFile.get(entry.area);
    if (!messages) byFile.set(entry.area, messages = {});
    messages[entry.key] = entry.source;
  }

  for (const locale of locales) {
    if (locale !== source && !isPseudoLocale(locale)) {
      throw new Error(
        `can't build ${locale}: only ${source} and ${
          PSEUDO_LOCALES.join(", ")
        } exist`,
      );
    }
    const dir = `${options.out}/${locale}`;
    await Deno.mkdir(dir, { recursive: true });
    for (const [area, messages] of byFile) {
      const pseudo = isPseudoLocale(locale);
      const source = pseudo ? pseudoCatalog(messages, locale) : messages;
      const sourceName = `${options.dir}/${area}.json` +
        (pseudo ? ` (${locale})` : "");
      let code: string;
      try {
        code = compileCatalog(source, {
          runtimeModule: options.runtime,
          sourceName,
        });
      } catch (error) {
        if (error instanceof CatalogError) {
          throw new Error(`${sourceName}:\n${error.message}`);
        }
        throw error;
      }
      const path = `${dir}/${area}.ts`;
      await Deno.writeTextFile(path, code);
      written.push(path);
      if (pseudo) {
        const jsonPath = `${dir}/${area}.json`;
        await Deno.writeTextFile(
          jsonPath,
          JSON.stringify(source, null, 2) + "\n",
        );
        written.push(jsonPath);
      }
    }
  }
  return written;
}
