// Catalog lint (05 §15.6, "Catalogs" row). Checks each message on its own and
// the review file. Usage checks (unused and missing keys) are in `usage.ts`.
// `native.json` must also stay inside the native-safe subset (`native.ts`).

import {
  MessageSyntaxError,
  type Model,
  parseMessage,
  validate,
  visit,
} from "messageformat";
import type { CatalogDir, Diagnostic, Entry, Severity } from "./catalog.ts";
import { CatalogError, compileCatalog } from "./compile.ts";
import { KNOWN_LITERAL_UNITS } from "./literal_units.ts";
import { analyzeNative, INFO_PLIST_KEYS } from "./native.ts";

/** Markup tags allowed in messages (05 §15.2), with the kinds and options. */
export const MARKUP: Readonly<
  Record<
    string,
    { readonly standalone: boolean; readonly required: readonly string[] }
  >
> = {
  b: { standalone: false, required: [] },
  i: { standalone: false, required: [] },
  nowrap: { standalone: false, required: [] },
  link: { standalone: false, required: ["to"] },
  term: { standalone: false, required: ["id"] },
  card: { standalone: false, required: ["id"] },
  question: { standalone: false, required: ["id"] },
  unit: { standalone: true, required: [] },
};

/** `<area>.<screen>.<element>`: dot-separated, at least two segments. */
const KEY = /^[a-z][A-Za-z0-9]*(\.[a-z0-9][A-Za-z0-9_]*)+$/;

/**
 * A number followed by a unit in message text (01 §0.6). Quantities go
 * through `:jl:distance`, `:jl:duration` and `:number`, so the unit follows
 * the game's unit set and the locale.
 */
const NUMBER_UNIT = new RegExp(
  "(?<![\\p{L}\\p{N}_.])[\\d¼½¾⅓⅔]+(?:[.,]\\d+)?\\s*" +
    "(?:km|kilomet(?:er|re)s?|mi|miles?|m|met(?:er|re)s?|ft|feet|foot|yd|" +
    "yards?|min|mins|minutes?|h|hr|hrs|hours?|s|sec|secs|seconds?)" +
    "(?![\\p{L}\\p{N}])",
  "iu",
);

/** Length hints by key shape (05 §15.6). Hints only warn. */
const LENGTH_HINTS: readonly {
  readonly test: RegExp;
  readonly max: number;
  readonly what: string;
}[] = [
  { test: /(^common\.action\.|Button$)/, max: 24, what: "button label" },
  { test: /\.tabTitle$/, max: 14, what: "tab title" },
];

const NUMERIC_FUNCTIONS = new Set(["number", "integer", "percent", "offset"]);
const PLURAL_CATEGORIES = new Set([
  "zero",
  "one",
  "two",
  "few",
  "many",
  "other",
]);

class Reporter {
  readonly diagnostics: Diagnostic[] = [];
  constructor(private readonly entry: Entry) {}

  report(severity: Severity, rule: string, message: string): void {
    this.diagnostics.push({
      severity,
      rule,
      file: this.entry.file,
      line: this.entry.line,
      key: this.entry.key,
      message,
    });
  }
}

function textOf(pattern: Model.Pattern): string {
  return pattern.filter((p): p is string => typeof p === "string").join("");
}

function checkMarkup(message: Model.Message, r: Reporter): void {
  visit(message, {
    pattern(pattern) {
      const open: string[] = [];
      for (const part of pattern) {
        if (typeof part === "string" || part.type !== "markup") continue;
        const spec = MARKUP[part.name];
        if (!spec) {
          if (part.kind !== "close") {
            r.report(
              "error",
              "markup",
              `markup {#${part.name}} is not allowed (allowed: ${
                Object.keys(MARKUP).join(", ")
              })`,
            );
          }
          continue;
        }
        if (spec.standalone && part.kind !== "standalone") {
          r.report("error", "markup", `${part.name} must be {#${part.name}/}`);
        } else if (!spec.standalone && part.kind === "standalone") {
          r.report("error", "markup", `${part.name} must have open and close`);
        }
        if (part.kind !== "close") {
          for (const name of spec.required) {
            if (!part.options || !(name in part.options)) {
              r.report(
                "error",
                "markup",
                `{#${part.name}} needs the option ${name}`,
              );
            }
          }
        }
        if (part.kind === "open") open.push(part.name);
        if (part.kind === "close") {
          if (open.pop() !== part.name) {
            r.report("error", "markup", `unbalanced {/${part.name}}`);
          }
        }
      }
      for (const name of open) {
        r.report("error", "markup", `{#${name}} is never closed`);
      }
    },
  });
}

function pluralCategories(locale: string, type: "cardinal" | "ordinal") {
  return new Intl.PluralRules(locale, { type }).resolvedOptions()
    .pluralCategories.filter((c) => c !== "other");
}

/** Every number selector covers the plural categories of the locale. */
function checkPlurals(
  message: Model.Message,
  locale: string,
  r: Reporter,
): void {
  if (message.type !== "select") return;
  message.selectors.forEach((selector, index) => {
    const declaration = message.declarations.find((d) =>
      d.name === selector.name
    );
    const ref = declaration?.value.functionRef;
    if (!ref || !NUMERIC_FUNCTIONS.has(ref.name)) return;
    const option = ref.options?.select;
    const mode = option?.type === "literal" ? option.value : "plural";
    if (mode === "exact") return;
    const type = mode === "ordinal" ? "ordinal" : "cardinal";
    const keys = new Set<string>();
    for (const variant of message.variants) {
      const key = variant.keys[index];
      if (key?.type !== "literal") continue;
      keys.add(key.value);
      if (!/^\d/.test(key.value) && !PLURAL_CATEGORIES.has(key.value)) {
        r.report(
          "error",
          "plural",
          `$${selector.name}: "${key.value}" is not a plural category or a number`,
        );
      }
    }
    for (const category of pluralCategories(locale, type)) {
      if (!keys.has(category)) {
        r.report(
          "error",
          "plural",
          `$${selector.name} has no variant for the ${locale} plural category "${category}"`,
        );
      }
    }
  });
}

function checkText(message: Model.Message, key: string, r: Reporter): void {
  const patterns: Model.Pattern[] = [];
  visit(message, { pattern: (p) => void patterns.push(p) });
  for (const pattern of patterns) {
    const text = textOf(pattern);
    const hit = NUMBER_UNIT.exec(text);
    // Listed gaps are policed by the content check (`content.ts`).
    if (hit && !KNOWN_LITERAL_UNITS.has(key)) {
      r.report(
        "error",
        "literal-unit",
        `"${
          hit[0].trim()
        }" is a number with a unit in text. Use :jl:distance, :jl:duration or :number.`,
      );
    }
    for (const hint of LENGTH_HINTS) {
      if (hint.test.test(key) && text.length > hint.max) {
        r.report(
          "warning",
          "length",
          `${hint.what} is ${text.length} characters, hint is ${hint.max}`,
        );
      }
    }
  }
}

/** Lints the messages and the review file of one catalog directory. */
export function lintCatalog(catalog: CatalogDir): Diagnostic[] {
  const diagnostics: Diagnostic[] = [...catalog.diagnostics];
  const parsed: Entry[] = [];

  for (const entry of catalog.entries) {
    const r = new Reporter(entry);
    if (!KEY.test(entry.key)) {
      r.report(
        "error",
        "key-format",
        "key must be dot-separated, start with a lowercase area and have at least two segments",
      );
    }
    if (typeof entry.source !== "string") {
      r.report("error", "mf2-syntax", "message must be a string");
      diagnostics.push(...r.diagnostics);
      continue;
    }
    let message: Model.Message;
    try {
      message = parseMessage(entry.source);
      validate(message);
    } catch (error) {
      if (!(error instanceof MessageSyntaxError)) throw error;
      r.report(
        "error",
        "mf2-syntax",
        `${error.message} (at offset ${error.start} of the message)`,
      );
      diagnostics.push(...r.diagnostics);
      continue;
    }
    if (entry.area === "native") {
      const { problems } = analyzeNative(message, {
        infoPlist: entry.key in INFO_PLIST_KEYS,
      });
      for (const problem of problems) r.report("error", "native", problem);
    }
    checkMarkup(message, r);
    checkPlurals(message, catalog.locale, r);
    checkText(message, entry.key, r);
    diagnostics.push(...r.diagnostics);
    parsed.push(entry);
  }

  // Functions, options, argument types and export names, with the compiler's
  // own checks, so lint and compile never disagree.
  const valid: Record<string, string> = {};
  for (const entry of parsed) valid[entry.key] = entry.source as string;
  try {
    compileCatalog(valid, {
      runtimeModule: "@jetlag/i18n",
      sourceName: "lint",
    });
  } catch (error) {
    if (!(error instanceof CatalogError)) throw error;
    const byKey = new Map(parsed.map((e) => [e.key, e]));
    for (const problem of error.problems) {
      const entry = byKey.get(problem.key);
      diagnostics.push({
        severity: "error",
        rule: "compile",
        file: entry?.file ?? catalog.dir,
        line: entry?.line,
        key: problem.key,
        message: problem.message,
      });
    }
  }

  const live = new Set(catalog.entries.map((e) => e.key));
  for (const key of Object.keys(catalog.review)) {
    if (!live.has(key)) {
      diagnostics.push({
        severity: "error",
        rule: "orphan-review",
        file: catalog.reviewPath,
        key,
        message: "review entry for a key that is not in the catalog " +
          "(run `i18n review prune`)",
      });
    }
  }
  return diagnostics;
}
