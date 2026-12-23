// Loads the DTCG source files and resolves them for one theme / look / density.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import StyleDictionary from "style-dictionary";
import type { DesignTokens, TransformedToken } from "style-dictionary/types";
import "./transforms.ts";

export const THEMES = ["light", "dark", "sunlight"] as const;
export const LOOKS = ["web", "ios", "android"] as const;
export const DENSITIES = ["default", "glove"] as const;
export type Theme = (typeof THEMES)[number];
export type Look = (typeof LOOKS)[number];
export type Density = (typeof DENSITIES)[number];

export interface Context {
  theme: Theme;
  look: Look;
  density: Density;
}

export const BASE: Context = {
  theme: "light",
  look: "web",
  density: "default",
};

export const MODES_KEY = "app.jetlag.modes";

type Json = { [key: string]: unknown };

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function findFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...findFiles(path));
    else if (name.endsWith(".tokens.json")) out.push(path);
  }
  return out;
}

function merge(target: Json, source: Json, where: string): void {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (isObject(existing) && isObject(value)) {
      merge(existing, value, `${where}.${key}`);
    } else if (existing === undefined) {
      target[key] = value;
    } else {
      throw new Error(`Duplicate token definition at ${where}.${key}`);
    }
  }
}

/** Reads and merges every `*.tokens.json` below `dir`. */
export function loadSource(dir: string): Json {
  const tree: Json = {};
  for (const file of findFiles(dir)) {
    merge(tree, JSON.parse(readFileSync(file, "utf8")) as Json, "");
  }
  return tree;
}

function activeModes(ctx: Context): string[] {
  const modes: string[] = [];
  if (ctx.theme !== "light") modes.push(ctx.theme);
  if (ctx.look !== "web") modes.push(ctx.look);
  if (ctx.density !== "default") modes.push(ctx.density);
  return modes;
}

/** Copy of the tree where each token's `$value` is replaced by the mode value of `ctx`. */
export function applyContext(tree: Json, ctx: Context): Json {
  const modes = activeModes(ctx);
  const walk = (node: Json): Json => {
    const out: Json = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === "$extensions") {
        out[key] = value;
      } else if (isObject(value)) {
        out[key] = walk(value);
      } else {
        out[key] = value;
      }
    }
    if ("$value" in node) {
      const ext = node["$extensions"];
      const byMode = isObject(ext) ? ext[MODES_KEY] : undefined;
      if (isObject(byMode)) {
        for (const mode of modes) {
          if (mode in byMode) out["$value"] = byMode[mode];
        }
      }
    }
    return out;
  };
  return walk(tree);
}

export const contextKey = (ctx: Context): string =>
  `${ctx.theme}/${ctx.look}/${ctx.density}`;

/** Every context the outputs need: the base plus one axis moved at a time. */
export function allContexts(): Context[] {
  const out: Context[] = [BASE];
  for (const theme of THEMES) {
    if (theme !== BASE.theme) out.push({ ...BASE, theme });
  }
  for (const look of LOOKS) if (look !== BASE.look) out.push({ ...BASE, look });
  for (const density of DENSITIES) {
    if (density !== BASE.density) out.push({ ...BASE, density });
  }
  return out;
}

export const pathKey = (token: TransformedToken): string =>
  token.path.join(".");

/** Style Dictionary instance for a resolved tree. `raw` has no transforms, `css` uses the CSS ones. */
export function createDictionary(tree: Json): StyleDictionary {
  return new StyleDictionary({
    tokens: tree as DesignTokens,
    usesDtcg: true,
    log: { warnings: "error", verbosity: "silent" },
    platforms: {
      raw: { transforms: ["attribute/cti", "name/kebab"] },
      css: { transformGroup: "wp/css" },
    },
  });
}

/** Tokens with references resolved and no value transforms. */
export async function rawTokens(
  tree: Json,
  ctx: Context,
): Promise<TransformedToken[]> {
  const sd = createDictionary(applyContext(tree, ctx));
  const dictionary = await sd.getPlatformTokens("raw");
  return dictionary.allTokens;
}
