// Native shell strings (05 §15.4). `messages/en/native.json` must stay inside
// the native-safe MF2 subset. This module checks the subset and generates:
//
//   - `Localizable.xcstrings` and `InfoPlist.xcstrings` for iOS,
//   - `res/values/strings.xml` for Android,
//   - `native-args.json`, the argument order of every message with arguments.
//
// The subset: text, `{$name}`, `{$name :string}`, `{$n :integer}`,
// `{$n :number}` without options, and one `.match` on one `:integer` selector
// with plural category keys and `*`. Arguments become positional in the order
// they first appear, the selector first.

import { type Model, parseMessage, validate } from "messageformat";
import type { CatalogDir } from "./catalog.ts";

export type ArgType = "string" | "integer" | "number";

export interface NativeArg {
  readonly name: string;
  readonly type: ArgType;
}

/** Text, or the 0-based index of an argument. */
export type Part = string | { readonly arg: number };

export type PluralCategory = "zero" | "one" | "two" | "few" | "many" | "other";

export interface NativeMessage {
  readonly args: readonly NativeArg[];
  /** The message, when it has no `.match`. */
  readonly text?: readonly Part[];
  /** Variants by plural category, when it has a `.match`. `*` is `other`. */
  readonly plural?: Readonly<Partial<Record<PluralCategory, readonly Part[]>>>;
}

/**
 * iOS `Info.plist` keys that take their text from a native message. Their
 * messages go to `InfoPlist.xcstrings` and take no arguments. Every other
 * message goes to `Localizable.xcstrings`.
 */
export const INFO_PLIST_KEYS: Readonly<Record<string, string>> = {
  "native.app.name": "CFBundleDisplayName",
  "native.permission.location": "NSLocationWhenInUseUsageDescription",
  "native.permission.camera": "NSCameraUsageDescription",
  "native.permission.microphone": "NSMicrophoneUsageDescription",
  "native.permission.photoLibrary": "NSPhotoLibraryUsageDescription",
};

const ARG_FUNCTIONS: Readonly<Record<string, ArgType>> = {
  string: "string",
  integer: "integer",
  number: "number",
};

const CATEGORIES = new Set(["zero", "one", "two", "few", "many"]);

export interface NativeAnalysis {
  readonly problems: readonly string[];
  readonly message?: NativeMessage;
}

/** Checks one parsed message against the subset and reads its structure. */
export function analyzeNative(
  message: Model.Message,
  options: { readonly infoPlist: boolean },
): NativeAnalysis {
  const problems: string[] = [];
  const problem = (text: string) => {
    if (!problems.includes(text)) problems.push(text);
  };

  /** Kinds named by `.input` declarations and inline functions. */
  const explicit = new Map<string, Set<ArgType>>();
  const declared = new Map<string, ArgType>();
  const order: string[] = [];
  const see = (name: string) => {
    if (!order.includes(name)) order.push(name);
  };
  const addKind = (name: string, kind: ArgType) => {
    let kinds = explicit.get(name);
    if (!kinds) explicit.set(name, kinds = new Set());
    kinds.add(kind);
  };

  function functionKind(ref: Model.FunctionRef): ArgType | undefined {
    if (ref.name.startsWith("jl:")) {
      problem(
        `:${ref.name} is not allowed. Format the value natively and pass a :string argument.`,
      );
      return undefined;
    }
    const kind = ARG_FUNCTIONS[ref.name];
    if (!kind) {
      problem(
        `:${ref.name} is not in the native subset (:string, :integer, :number)`,
      );
      return undefined;
    }
    if (ref.options && Object.keys(ref.options).length > 0) {
      problem(`options on :${ref.name} are not in the native subset`);
    }
    return kind;
  }

  for (const declaration of message.declarations) {
    if (declaration.type === "local") {
      problem(".local is not in the native subset");
      continue;
    }
    const ref = declaration.value.functionRef;
    const kind = ref ? functionKind(ref) : undefined;
    if (kind) {
      declared.set(declaration.name, kind);
      addKind(declaration.name, kind);
    }
  }

  /** Text, or an argument by name until the order is known. */
  type RawPart = string | { readonly name: string };
  const parts = (pattern: Model.Pattern): RawPart[] => {
    const out: RawPart[] = [];
    for (const part of pattern) {
      if (typeof part === "string") {
        if (part.includes("%")) {
          problem(
            '"%" is not allowed in text, it clashes with format specifiers',
          );
        }
        out.push(part);
      } else if (part.type === "markup") {
        problem("markup is not in the native subset");
      } else if (part.arg?.type !== "variable") {
        problem("only {$variable} placeholders are in the native subset");
      } else {
        const name = part.arg.name;
        see(name);
        if (part.functionRef) {
          const kind = functionKind(part.functionRef);
          if (kind) addKind(name, kind);
        }
        out.push({ name });
      }
    }
    return out;
  };

  let selector: string | undefined;
  const raw: { category: PluralCategory | undefined; parts: RawPart[] }[] = [];
  if (message.type === "select") {
    if (message.selectors.length !== 1) {
      problem("a .match needs exactly one selector in the native subset");
    }
    selector = message.selectors[0]?.name;
    if (selector !== undefined) {
      see(selector);
      if (declared.get(selector) !== "integer") {
        problem(`the selector $${selector} must be declared with :integer`);
      }
    }
    const seen = new Set<string>();
    for (const variant of message.variants) {
      const key = variant.keys[0];
      let category: PluralCategory | undefined;
      if (!key) continue;
      if (key.type === "*") {
        category = "other";
      } else if (CATEGORIES.has(key.value)) {
        category = key.value as PluralCategory;
      } else if (key.value === "other") {
        problem('use * for the "other" variant');
      } else {
        problem(
          `variant key "${key.value}" is not a plural category (zero, one, two, few, many) or *`,
        );
      }
      if (category) {
        if (seen.has(category)) problem(`duplicate variant "${category}"`);
        seen.add(category);
      }
      raw.push({ category, parts: parts(variant.value) });
    }
    if (!seen.has("other")) problem("a .match needs a * variant");
  } else {
    raw.push({ category: undefined, parts: parts(message.pattern) });
  }

  const args: NativeArg[] = [];
  const index = new Map<string, number>();
  const names = selector !== undefined
    ? [selector, ...order.filter((n) => n !== selector)]
    : order;
  for (const name of names) {
    const kinds = explicit.get(name);
    if (kinds && kinds.size > 1) {
      problem(`$${name} is used as ${[...kinds].join(" and ")}`);
    }
    index.set(name, args.length);
    args.push({ name, type: kinds ? [...kinds][0]! : "string" });
  }

  if (options.infoPlist && (args.length > 0 || message.type === "select")) {
    problem("an Info.plist message takes no arguments and has no .match");
  }

  if (problems.length > 0) return { problems };
  const resolve = (list: RawPart[]): Part[] =>
    list.map((p) => typeof p === "string" ? p : { arg: index.get(p.name)! });
  if (message.type === "message") {
    return { problems, message: { args, text: resolve(raw[0]!.parts) } };
  }
  const plural: Partial<Record<PluralCategory, Part[]>> = {};
  for (const v of raw) plural[v.category!] = resolve(v.parts);
  return { problems, message: { args, plural } };
}

/** Parses a message source and checks the subset. For lint. */
export function checkNativeSource(
  key: string,
  source: string,
): readonly string[] {
  const message = parseMessage(source);
  validate(message);
  return analyzeNative(message, { infoPlist: key in INFO_PLIST_KEYS }).problems;
}

const PLATFORM_SPEC: Readonly<
  Record<"ios" | "android", Readonly<Record<ArgType, string>>>
> = {
  ios: { string: "@", integer: "lld", number: "f" },
  android: { string: "s", integer: "d", number: "f" },
};

function escapeAndroid(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll("'", "\\'")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replace(/^([@?])/, "\\$1");
}

function render(
  parts: readonly Part[],
  args: readonly NativeArg[],
  platform: "ios" | "android",
): string {
  let out = "";
  for (const part of parts) {
    if (typeof part === "string") {
      out += platform === "android" ? escapeAndroid(part) : part;
    } else {
      out += `%${part.arg + 1}$${
        PLATFORM_SPEC[platform][args[part.arg]!.type]
      }`;
    }
  }
  return out;
}

export class NativeError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join("\n"));
    this.name = "NativeError";
  }
}

export interface GeneratedFiles {
  readonly localizable: string;
  readonly infoPlist: string;
  readonly androidStrings: string;
  readonly args: string;
}

type Json = string | number | readonly Json[] | {
  readonly [key: string]: Json;
};

/** Xcode's JSON style: sorted keys, `"key" : value`, two-space indent. */
function xcodeJson(value: Json, indent = ""): string {
  if (typeof value === "string" || typeof value === "number") {
    return JSON.stringify(value);
  }
  const next = indent + "  ";
  if (Array.isArray(value)) {
    return value.length === 0
      ? "[\n\n" + indent + "]"
      : "[\n" + value.map((v) => next + xcodeJson(v, next)).join(",\n") + "\n" +
        indent + "]";
  }
  const entries = Object.entries(value as Record<string, Json>)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return "{\n\n" + indent + "}";
  return "{\n" +
    entries.map(([k, v]) =>
      `${next}${JSON.stringify(k)} : ${xcodeJson(v, next)}`
    )
      .join(",\n") +
    "\n" + indent + "}";
}

function unit(value: string): Json {
  return { stringUnit: { state: "translated", value } };
}

function catalogEntry(
  message: NativeMessage,
  locale: string,
  comment: string | undefined,
): Json {
  let localization: Json;
  if (message.text) {
    localization = unit(render(message.text, message.args, "ios"));
  } else {
    // The selector is argument 1. A substitution keeps other numeric
    // arguments in the variants unambiguous.
    const selector = message.args[0]!;
    const name = selector.name.replace(/[^A-Za-z0-9_]/g, "_");
    localization = {
      stringUnit: { state: "translated", value: `%#@${name}@` },
      substitutions: {
        [name]: {
          argNum: 1,
          formatSpecifier: "lld",
          variations: {
            plural: Object.fromEntries(
              Object.entries(message.plural!).map(([category, parts]) => [
                category,
                unit(render(parts, message.args, "ios")),
              ]),
            ),
          },
        },
      },
    };
  }
  return {
    ...(comment ? { comment } : {}),
    extractionState: "manual",
    localizations: { [locale]: localization },
  };
}

function xcstrings(
  locale: string,
  strings: Record<string, Json>,
): string {
  return xcodeJson({ sourceLanguage: locale, strings, version: "1.1" }) + "\n";
}

const XML_HEADER =
  "<!-- Generated by `deno task i18n native` from messages/en/native.json. Do not edit. -->";

function androidEntry(name: string, message: NativeMessage): string {
  if (message.text) {
    return `  <string name="${name}">${
      render(message.text, message.args, "android")
    }</string>`;
  }
  const items = Object.entries(message.plural!).map(([category, parts]) =>
    `    <item quantity="${category}">${
      render(parts, message.args, "android")
    }</item>`
  );
  return `  <plurals name="${name}">\n${items.join("\n")}\n  </plurals>`;
}

/** Android resource name of a message key. */
export function androidName(key: string): string {
  return key.replaceAll(".", "_");
}

function sortedPlural(message: NativeMessage): NativeMessage {
  if (!message.plural) return message;
  const order: PluralCategory[] = [
    "zero",
    "one",
    "two",
    "few",
    "many",
    "other",
  ];
  const plural: Partial<Record<PluralCategory, readonly Part[]>> = {};
  for (const c of order) if (message.plural[c]) plural[c] = message.plural[c];
  return { ...message, plural };
}

/**
 * Generates the native files from a source-locale catalog. Reads the entries
 * of the `native` area only. Throws `NativeError` for anything outside the
 * subset, or when an Info.plist message is missing.
 */
export function generateNative(catalog: CatalogDir): GeneratedFiles {
  const problems: string[] = [];
  const messages = new Map<string, NativeMessage>();
  for (const entry of catalog.entries) {
    if (entry.area !== "native") continue;
    const where = `${entry.file}:${entry.line}: ${entry.key}`;
    if (typeof entry.source !== "string") {
      problems.push(`${where}: message must be a string`);
      continue;
    }
    try {
      const message = parseMessage(entry.source);
      validate(message);
      const result = analyzeNative(message, {
        infoPlist: entry.key in INFO_PLIST_KEYS,
      });
      for (const p of result.problems) problems.push(`${where}: ${p}`);
      if (result.message) messages.set(entry.key, sortedPlural(result.message));
    } catch (error) {
      problems.push(
        `${where}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  for (const key of Object.keys(INFO_PLIST_KEYS)) {
    if (!messages.has(key) && problems.length === 0) {
      problems.push(`native.json has no message ${key} (needed by Info.plist)`);
    }
  }
  if (problems.length > 0) throw new NativeError(problems);

  const keys = [...messages.keys()].sort();
  const comments = (key: string) => catalog.review[key]?.context;
  const localizable: Record<string, Json> = {};
  const infoPlist: Record<string, Json> = {};
  const argOrders: Record<string, Json> = {};
  const android: string[] = [];
  for (const key of keys) {
    const message = messages.get(key)!;
    const plistKey = INFO_PLIST_KEYS[key];
    if (plistKey) {
      infoPlist[plistKey] = catalogEntry(
        message,
        catalog.locale,
        comments(key),
      );
    } else {
      localizable[key] = catalogEntry(message, catalog.locale, comments(key));
    }
    if (message.args.length > 0) {
      argOrders[key] = message.args.map((a) => `${a.name}: ${a.type}`);
    }
    android.push(androidEntry(androidName(key), message));
  }
  return {
    localizable: xcstrings(catalog.locale, localizable),
    infoPlist: xcstrings(catalog.locale, infoPlist),
    androidStrings: `<?xml version="1.0" encoding="utf-8"?>\n${XML_HEADER}\n` +
      `<resources>\n${android.join("\n")}\n</resources>\n`,
    args: JSON.stringify(argOrders, null, 2) + "\n",
  };
}
