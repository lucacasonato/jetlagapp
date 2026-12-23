// Resolves the token tree for every context and works out which axis each token varies on.
import type { TransformedToken } from "style-dictionary/types";
import {
  allContexts,
  applyContext,
  BASE,
  type Context,
  contextKey,
  createDictionary,
  loadSource,
  pathKey,
} from "./source.ts";

export type TokenMap = Map<string, TransformedToken>;
export type Axis = "theme" | "look" | "density";

export interface Resolved {
  /** References resolved, no value transforms. Keyed by context, then by dotted path. */
  raw: Map<string, TokenMap>;
  /** Same with the CSS transforms applied. */
  css: Map<string, TokenMap>;
  /** Dotted paths in source order. */
  keys: string[];
  /** The axis a token varies on, or undefined when it is the same everywhere. */
  axis: Map<string, Axis>;
}

const toMap = (tokens: TransformedToken[]): TokenMap =>
  new Map(tokens.map((t) => [pathKey(t), t]));

const same = (
  a: TransformedToken | undefined,
  b: TransformedToken | undefined,
): boolean => JSON.stringify(a?.$value) === JSON.stringify(b?.$value);

export const ctxOf = (axis: Axis, name: string): Context => ({
  ...BASE,
  [axis]: name,
});

export async function resolveAll(
  tree: ReturnType<typeof loadSource>,
): Promise<Resolved> {
  const raw = new Map<string, TokenMap>();
  const css = new Map<string, TokenMap>();
  for (const ctx of allContexts()) {
    const sd = createDictionary(applyContext(tree, ctx));
    raw.set(
      contextKey(ctx),
      toMap((await sd.getPlatformTokens("raw")).allTokens),
    );
    css.set(
      contextKey(ctx),
      toMap((await sd.getPlatformTokens("css")).allTokens),
    );
  }
  const base = raw.get(contextKey(BASE))!;
  const keys = [...base.keys()];
  const axis = new Map<string, Axis>();
  for (const key of keys) {
    const varies: Axis[] = [];
    for (const ctx of allContexts()) {
      if (contextKey(ctx) === contextKey(BASE)) continue;
      const a: Axis = ctx.theme !== BASE.theme
        ? "theme"
        : ctx.look !== BASE.look
        ? "look"
        : "density";
      if (
        !same(raw.get(contextKey(ctx))!.get(key), base.get(key)) &&
        !varies.includes(a)
      ) {
        varies.push(a);
      }
    }
    if (varies.length > 1) {
      throw new Error(
        `${key} varies on more than one axis: ${varies.join(", ")}`,
      );
    }
    const only = varies[0];
    if (only) axis.set(key, only);
  }
  return { raw, css, keys, axis };
}

export const baseKey = contextKey(BASE);
