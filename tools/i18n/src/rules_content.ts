// Rule articles for the Rules tab (03 §2.4, 01 §0.6): loading, argument
// binding and plain-text rendering.
//
// Texts are MF2 messages in `content/en/rules/*.json`. What is not text lives
// in `content/rules/articles.json`: the order of blocks in each article, the
// images, and for every message the binding of each MF2 argument to a value
// in the rules catalog (`@jetlag/rules`) or an inline paired value. A text
// never carries a size- or unit-dependent number, so the rulebook text and
// the rules data can't drift apart (01 §0.6).

import { formatReference } from "@jetlag/i18n/reference";
import type { FormatContext } from "@jetlag/i18n";
import type { Size, UnitSystem } from "@jetlag/rules";
import { loadTemporal } from "@jetlag/time";

await loadTemporal();
const rules = (await import("@jetlag/rules")) as unknown as Record<
  string,
  unknown
>;
const {
  getQuestion,
  getCategory,
  baseCard,
  resolveCatalogRef,
  questionsForSize,
} = rules as unknown as {
  getQuestion(id: string): {
    param?: unknown;
    measures?: readonly unknown[];
  };
  getCategory(id: string): {
    reward: { draw: number; keep: number };
    chaliceReward: { draw: number; keep: number };
  };
  baseCard(id: string): object | undefined;
  resolveCatalogRef(card: object, ref: string): unknown;
  questionsForSize(size: Size): readonly unknown[];
};

export type { Size, UnitSystem };
export const SIZES: readonly Size[] = ["S", "M", "L"];
export const UNIT_SYSTEMS: readonly UnitSystem[] = ["imperial", "metric"];

type SizeSel = Size | readonly Size[];
type Printed = { readonly unit: string; readonly value: number };

/** Where the value of one MF2 argument comes from. */
export type Binding =
  /** An exported constant of `@jetlag/rules`; `size` picks from a by-size table. */
  | {
    readonly kind: "const";
    readonly name: string;
    readonly size?: SizeSel;
    readonly path?: readonly string[];
  }
  /** A catalog question: its `param`, or one of its `measures`. */
  | {
    readonly kind: "question";
    readonly id: string;
    readonly field: "param" | "measure";
    readonly index?: number;
  }
  /** A base card's catalog value (`CardDef` path, as in `messageArgs`). */
  | {
    readonly kind: "card";
    readonly id: string;
    readonly ref: string;
    readonly size?: SizeSel;
  }
  /** Cards drawn and kept for a question category. */
  | {
    readonly kind: "category";
    readonly id: string;
    readonly field:
      | "draw"
      | "keep"
      | "discard"
      | "chaliceDraw"
      | "chaliceKeep";
  }
  /** Number of questions available in a game size. */
  | { readonly kind: "count"; readonly size: Size }
  /** A paired length printed in the rulebook and absent from the catalog. */
  | {
    readonly kind: "paired";
    readonly imperial: Printed;
    readonly metric: Printed;
  }
  /** A number printed per unit system (speeds, areas). */
  | {
    readonly kind: "pairedNumber";
    readonly imperial: number;
    readonly metric: number;
  }
  /** A duration printed in the rulebook and absent from the catalog. */
  | { readonly kind: "duration"; readonly value: string }
  /** The name of a game size, from the shared messages. */
  | { readonly kind: "sizeName"; readonly size: Size }
  /** Another message, rendered in the game's units (unit words). */
  | { readonly kind: "message"; readonly key: string }
  /** `"imperial"` or `"metric"`. */
  | { readonly kind: "units" };

export type Args = Readonly<Record<string, Binding>>;

type Common = {
  /** Game sizes the block is shown in; every size when absent. */
  readonly sizes?: readonly Size[];
};

export type Block =
  & Common
  & (
    | { readonly type: "p"; readonly key: string; readonly args?: Args }
    | {
      readonly type: "heading";
      readonly level: 2 | 3;
      readonly key: string;
      readonly args?: Args;
    }
    | {
      readonly type: "list";
      readonly ordered: boolean;
      readonly items: readonly { readonly key: string; readonly args?: Args }[];
    }
    | {
      readonly type: "table";
      readonly head?: readonly { readonly key: string }[];
      readonly rows: readonly {
        readonly sizes?: readonly Size[];
        readonly cells: readonly Cell[];
      }[];
    }
    | {
      readonly type: "image";
      readonly id: string;
      readonly alt: string;
    }
    | {
      readonly type: "quote";
      readonly items: readonly { readonly key: string }[];
    }
    | { readonly type: "banner"; readonly key: string }
  );

export type Cell =
  | { readonly type: "sizePill"; readonly size: Size }
  | { readonly type: "text"; readonly key: string; readonly args?: Args };

export interface Article {
  readonly id: string;
  readonly title: string;
  readonly blocks: readonly Block[];
}

export interface Chapter {
  readonly id: string;
  readonly title: string;
  /** Who can read it outside a game (03 §1.1): everyone, base unlock, expansion unlock. */
  readonly access: "open" | "base" | "expansion";
  readonly articles: readonly Article[];
}

export interface ArticlesFile {
  readonly images: Readonly<Record<string, { readonly path: string }>>;
  readonly chapters: readonly Chapter[];
}

export const CONTENT = new URL("../../../content/", import.meta.url);
export const REPO = new URL("../../../", import.meta.url);

export interface RulesContent {
  readonly articles: ArticlesFile;
  /** Every message, keyed by id. */
  readonly messages: Readonly<Record<string, string>>;
  /** Messages per file, as stored. */
  readonly files: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly review: Readonly<Record<string, { status: string }>>;
}

export async function loadRulesContent(): Promise<RulesContent> {
  const dir = new URL("en/rules/", CONTENT);
  const files: Record<string, Record<string, string>> = {};
  const messages: Record<string, string> = {};
  const names: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (
      entry.isFile && entry.name.endsWith(".json") &&
      !entry.name.startsWith("_")
    ) names.push(entry.name);
  }
  for (const name of names.sort()) {
    const data = JSON.parse(await Deno.readTextFile(new URL(name, dir)));
    files[name] = data;
    for (const [key, text] of Object.entries<string>(data)) {
      if (key === "$schema") continue;
      if (key in messages) throw new Error(`duplicate key ${key}`);
      messages[key] = text;
    }
  }
  const articles = JSON.parse(
    await Deno.readTextFile(new URL("rules/articles.json", CONTENT)),
  ) as ArticlesFile;
  const review = JSON.parse(
    await Deno.readTextFile(new URL("_review.json", dir)),
  );
  return { articles, messages, files, review };
}

// --- Bindings ---------------------------------------------------------------

/** Values that stand in for the rules' own values where the catalog has none. */
export interface Resolved {
  readonly value: unknown;
  /** Set when the printed materials have no value for the unit system. */
  readonly note?: "metric-missing";
}

type Fn = (key: string, units: UnitSystem) => string;

function sizesOf(sel: SizeSel | undefined): readonly Size[] | undefined {
  if (sel === undefined) return undefined;
  return typeof sel === "string" ? [sel] : sel;
}

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Temporal.Duration && b instanceof Temporal.Duration) {
    return Temporal.Duration.compare(a, b) === 0;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

function bySize(value: unknown, sel: SizeSel | undefined, what: string) {
  const sizes = sizesOf(sel);
  if (sizes === undefined) return value;
  const table = value as Record<Size, unknown>;
  const [first, ...rest] = sizes.map((s) => table[s]);
  for (const other of rest) {
    if (!same(first, other)) {
      throw new Error(`${what} differs between sizes ${sizes.join(", ")}`);
    }
  }
  return first;
}

function walk(value: unknown, path: readonly string[]): unknown {
  let node = value;
  for (const part of path) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return node;
}

/** Resolves one binding for a game's unit system. */
export function resolveBinding(
  binding: Binding,
  units: UnitSystem,
  message: Fn,
): Resolved {
  switch (binding.kind) {
    case "const": {
      if (!(binding.name in rules)) {
        throw new Error(`no export ${binding.name} in @jetlag/rules`);
      }
      const sized = bySize(rules[binding.name], binding.size, binding.name);
      const value = binding.path ? walk(sized, binding.path) : sized;
      if (value === undefined) throw new Error(`no value for ${binding.name}`);
      return { value };
    }
    case "question": {
      const q = getQuestion(binding.id);
      const value = binding.field === "param"
        ? q.param
        : q.measures?.[binding.index ?? 0];
      if (value === undefined || "kind" in (value as object)) {
        throw new Error(`question ${binding.id} has no ${binding.field}`);
      }
      const paired = value as { imperial: unknown; metric: unknown };
      // The printed materials give no metric value: show the printed one.
      if (paired.metric === null) {
        return { value: paired.imperial, note: "metric-missing" };
      }
      return { value };
    }
    case "card": {
      const card = baseCard(binding.id);
      if (card === undefined) throw new Error(`no card ${binding.id}`);
      const value = resolveCatalogRef(card, binding.ref);
      if (value === undefined) {
        throw new Error(`card ${binding.id} has no ${binding.ref}`);
      }
      return { value: bySize(value, binding.size, binding.ref) };
    }
    case "category": {
      const c = getCategory(binding.id);
      switch (binding.field) {
        case "draw":
          return { value: c.reward.draw };
        case "keep":
          return { value: c.reward.keep };
        case "discard":
          return { value: c.reward.draw - c.reward.keep };
        case "chaliceDraw":
          return { value: c.chaliceReward.draw };
        case "chaliceKeep":
          return { value: c.chaliceReward.keep };
      }
      break;
    }
    case "count":
      return { value: questionsForSize(binding.size).length };
    case "paired":
      return { value: { imperial: binding.imperial, metric: binding.metric } };
    case "pairedNumber":
      return { value: binding[units] };
    case "duration":
      return { value: Temporal.Duration.from(binding.value) };
    case "sizeName":
      return { value: message(`rules.shared.size.${binding.size}`, units) };
    case "message":
      return { value: message(binding.key, units) };
    case "units":
      return { value: units };
  }
  throw new Error("unreachable");
}

// --- Rendering --------------------------------------------------------------

export interface RenderOptions {
  readonly size?: Size;
  readonly units: UnitSystem;
  /** Turns a key and arguments into text; defaults to the reference runtime. */
  readonly format?: (
    key: string,
    args: Record<string, unknown>,
    ctx: FormatContext,
  ) => string;
}

export interface Rendered {
  readonly text: string;
  /** Keys of messages that fell back on a printed value. */
  readonly notes: readonly string[];
  /** Keys of every message used. */
  readonly keys: readonly string[];
}

/** Plain text: no bidi isolation around arguments. */
export function formatContext(units: UnitSystem): FormatContext {
  return { locale: "en", units, bidiIsolation: "none" };
}

/** Checks that the arguments of a message and its bindings agree. */
export function messageVariables(source: string): Set<string> {
  // Variables in `.input`, `.local` and placeholders, minus local names.
  const locals = new Set<string>();
  for (const m of source.matchAll(/\.local\s+\$([A-Za-z_][\w-]*)/g)) {
    locals.add(m[1]!);
  }
  const used = new Set<string>();
  for (const m of source.matchAll(/\$([A-Za-z_][\w-]*)/g)) {
    if (!locals.has(m[1]!)) used.add(m[1]!);
  }
  return used;
}

class Renderer {
  readonly notes: string[] = [];
  readonly keys = new Set<string>();
  constructor(
    readonly content: RulesContent,
    readonly options: RenderOptions,
  ) {}

  private format(key: string, args: Record<string, unknown>): string {
    this.keys.add(key);
    const source = this.content.messages[key];
    if (source === undefined) throw new Error(`no message ${key}`);
    const ctx = formatContext(this.options.units);
    const errors: unknown[] = [];
    const text = this.options.format
      ? this.options.format(key, args, {
        ...ctx,
        onError: (e) => errors.push(e),
      })
      : formatReference(source, args, ctx, (e) => errors.push(e));
    if (errors.length > 0) {
      throw new Error(`${key}: ${errors.map(String).join("; ")}`);
    }
    return text;
  }

  message(key: string, args: Args | undefined): string {
    const source = this.content.messages[key];
    if (source === undefined) throw new Error(`no message ${key}`);
    const wanted = messageVariables(source);
    const given = new Set(Object.keys(args ?? {}));
    for (const name of wanted) {
      if (!given.has(name)) throw new Error(`${key}: no binding for $${name}`);
    }
    for (const name of given) {
      if (!wanted.has(name)) throw new Error(`${key}: unused binding ${name}`);
    }
    const values: Record<string, unknown> = {};
    for (const [name, binding] of Object.entries(args ?? {})) {
      const r = resolveBinding(
        binding,
        this.options.units,
        (k) => this.message(k, this.sharedArgs(k)),
      );
      if (r.note !== undefined) this.notes.push(key);
      values[name] = r.value;
    }
    return this.format(key, values);
  }

  /** Shared messages (unit words, size names) only use `units`. */
  private sharedArgs(key: string): Args | undefined {
    const source = this.content.messages[key];
    return source !== undefined && messageVariables(source).has("units")
      ? { units: { kind: "units" } }
      : undefined;
  }

  block(block: Block, lines: string[]): void {
    const { size } = this.options;
    if (size !== undefined && block.sizes && !block.sizes.includes(size)) {
      return;
    }
    switch (block.type) {
      case "p":
        lines.push(this.message(block.key, block.args), "");
        break;
      case "heading":
        lines.push(
          `${"#".repeat(block.level + 1)} ${
            this.message(block.key, block.args)
          }`,
          "",
        );
        break;
      case "list":
        block.items.forEach((item, i) =>
          lines.push(
            `${block.ordered ? `${i + 1}.` : "-"} ${
              this.message(item.key, item.args)
            }`,
          )
        );
        lines.push("");
        break;
      case "table": {
        const row = (cells: string[]) => lines.push(`| ${cells.join(" | ")} |`);
        if (block.head) {
          row(block.head.map((h) => this.message(h.key, undefined)));
          row(block.head.map(() => "---"));
        }
        for (const r of block.rows) {
          if (size !== undefined && r.sizes && !r.sizes.includes(size)) {
            continue;
          }
          row(
            r.cells.map((c) =>
              c.type === "sizePill"
                ? this.message(`rules.shared.size.${c.size}`, undefined)
                : this.message(c.key, c.args)
            ),
          );
        }
        lines.push("");
        break;
      }
      case "image":
        lines.push(
          `[image ${block.id}: ${this.message(block.alt, undefined)}]`,
          "",
        );
        break;
      case "quote":
        for (const item of block.items) {
          for (const line of this.message(item.key, undefined).split("\n")) {
            lines.push(`> ${line}`);
          }
          lines.push(">");
        }
        lines.pop();
        lines.push("");
        break;
      case "banner":
        lines.push(`[banner] ${this.message(block.key, undefined)}`, "");
        break;
    }
  }
}

/** Renders one article as plain text, only the blocks that apply to `size`. */
export function renderArticle(
  content: RulesContent,
  article: Article,
  options: RenderOptions,
): Rendered {
  const r = new Renderer(content, options);
  const lines = [`## ${r.message(article.title, undefined)}`, ""];
  for (const block of article.blocks) r.block(block, lines);
  return {
    text: lines.join("\n").trimEnd() + "\n",
    notes: r.notes,
    keys: [...r.keys],
  };
}

/** Renders a chapter title and all its articles. */
export function renderChapter(
  content: RulesContent,
  chapter: Chapter,
  options: RenderOptions,
): Rendered {
  const r = new Renderer(content, options);
  const out: string[] = [`# ${r.message(chapter.title, undefined)}`, ""];
  const notes = [...r.notes];
  const keys = new Set(r.keys);
  for (const article of chapter.articles) {
    const a = renderArticle(content, article, options);
    out.push(a.text);
    notes.push(...a.notes);
    a.keys.forEach((k) => keys.add(k));
  }
  return { text: out.join("\n"), notes, keys: [...keys] };
}

if (import.meta.main) {
  // deno run --allow-read tools/i18n/src/rules_content.ts [S|M|L] [imperial|metric]
  const [sizeArg, unitsArg] = Deno.args;
  const content = await loadRulesContent();
  const size = SIZES.find((s) => s === sizeArg);
  const units = unitsArg === "metric" ? "metric" : "imperial";
  for (const chapter of content.articles.chapters) {
    console.log(
      renderChapter(content, chapter, {
        ...(size === undefined ? {} : { size }),
        units,
      }).text,
    );
  }
}
