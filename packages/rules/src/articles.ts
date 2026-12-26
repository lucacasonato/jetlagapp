// What a rule article is made of (03 §2.4, 01 §0.6): the block structure from
// `content/rules/articles.json` and the bindings that give each MF2 argument
// of a message its value from this package. The texts live in `content/en`;
// a text never carries a size- or unit-dependent number, so the rulebook text
// and the rules data cannot drift apart. The content tool and the client use
// the same resolver.
import * as rules from "./index.ts";
import type { Size, UnitSystem } from "./units.ts";

type SizeSel = Size | readonly Size[];
type Printed = { readonly unit: string; readonly value: number };

/** Where the value of one MF2 argument comes from. */
export type Binding =
  /** An exported constant of this package; `size` picks from a by-size table. */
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

/** Who can read a chapter outside a game (03 §1.1): everyone, base unlock, expansion unlock. */
export type ChapterAccess = "open" | "base" | "expansion";

export interface Chapter {
  readonly id: string;
  readonly title: string;
  readonly access: ChapterAccess;
  readonly articles: readonly Article[];
}

export interface ArticlesFile {
  readonly images: Readonly<Record<string, { readonly path: string }>>;
  readonly chapters: readonly Chapter[];
}

/** A resolved argument. */
export interface Resolved {
  readonly value: unknown;
  /** Set when the printed materials have no value for the unit system. */
  readonly note?: "metric-missing";
}

/**
 * Turns the key of a shared message into the value of an argument in a unit
 * system: its text, or a message reference that the catalog resolves.
 */
export type MessageText = (key: string, units: UnitSystem) => unknown;

const named = rules as unknown as Readonly<Record<string, unknown>>;
const {
  getQuestion,
  getCategory,
  baseCard,
  resolveCatalogRef,
  questionsForSize,
} = rules as unknown as {
  getQuestion(id: string): { param?: unknown; measures?: readonly unknown[] };
  getCategory(id: string): {
    reward: { draw: number; keep: number };
    chaliceReward: { draw: number; keep: number };
  };
  baseCard(id: string): object | undefined;
  resolveCatalogRef(card: object, ref: string): unknown;
  questionsForSize(size: Size): readonly unknown[];
};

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
  message: MessageText,
): Resolved {
  switch (binding.kind) {
    case "const": {
      if (!(binding.name in named)) {
        throw new Error(`no export ${binding.name} in @jetlag/rules`);
      }
      const sized = bySize(named[binding.name], binding.size, binding.name);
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
