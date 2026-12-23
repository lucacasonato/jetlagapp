// What compiled message functions call: value resolution with error
// fallbacks, variant selection and the output builder.

import { fallback } from "./functions.ts";
import { cached, localeDir } from "./intl.ts";
import type {
  Dir,
  FormatContext,
  Msg,
  MsgPart,
  MsgParts,
  Val,
} from "./types.ts";

const LRI = "\u2066";
const RLI = "\u2067";
const FSI = "\u2068";
const PDI = "\u2069";

/**
 * Resolves one value. If it throws, `onError` is called and the result
 * formats as `{source}` (the MF2 fallback representation).
 */
export function ev(c: FormatContext, source: string, make: () => Val): Val {
  try {
    return make();
  } catch (error) {
    c.onError?.(error);
    return fallback(source);
  }
}

/**
 * Chooses a variant (MF2 `.match`). `variants[i]` holds the keys of variant
 * `i`, with `null` for the catch-all. Returns the index, or -1 if none
 * matches. A selector that can't select (no `select`, or it throws) matches
 * only `*`.
 */
export function pick(
  selectors: readonly Val[],
  variants: ReadonlyArray<ReadonlyArray<string | null>>,
  c: FormatContext,
): number {
  type Sel = {
    select: (keys: ReadonlySet<string>) => string | null;
    best: string | null;
    keys: Set<string> | null;
  };
  const sels: Sel[] = selectors.map((v) => ({
    select: v.select ? v.select.bind(v) : () => null,
    best: null,
    keys: null,
  }));
  const all = variants.map((_, i) => i);
  let candidates = all;
  loop:
  for (let i = 0; i < sels.length; ++i) {
    const sel = sels[i]!;
    if (!sel.keys) {
      sel.keys = new Set();
      for (const index of candidates) {
        const key = variants[index]![i];
        if (key === undefined) break loop;
        if (key !== null) sel.keys.add(key);
      }
    }
    try {
      sel.best = sel.keys.size ? sel.select(sel.keys) : null;
    } catch (error) {
      c.onError?.(error);
      sel.select = () => null;
      sel.best = null;
    }
    candidates = candidates.filter((index) => {
      const key = variants[index]![i];
      return key === null ? sel.best == null : sel.best === key;
    });
    if (candidates.length === 0) {
      if (i === 0) break;
      const prev = sels[i - 1]!;
      if (prev.best == null) prev.keys?.clear();
      else prev.keys?.delete(prev.best);
      for (let j = i; j < sels.length; ++j) sels[j]!.keys = null;
      candidates = all;
      i = -1;
    }
  }
  return candidates[0] ?? -1;
}

/** Collects the parts of one message. */
export class Out {
  readonly parts: MsgPart[] = [];
  readonly c: FormatContext;
  readonly isolate: boolean;
  readonly dir: Dir;

  constructor(c: FormatContext) {
    this.c = c;
    this.isolate = c.bidiIsolation !== "none";
    this.dir = cached("dir", c.locale, {}, () => localeDir(c.locale));
  }

  /** Literal text. */
  t(text: string): void {
    if (text === "") return;
    const last = this.parts[this.parts.length - 1];
    if (last?.type === "text") {
      this.parts[this.parts.length - 1] = {
        type: "text",
        value: last.value + text,
      };
    } else this.parts.push({ type: "text", value: text });
  }

  /** A resolved value. `source` is the fallback text if it can't format. */
  x(v: Val, source: string): void {
    let text: string;
    let dir = v.dir;
    if (v.type === "fallback") {
      text = `{${source}}`;
    } else {
      try {
        text = v.toString();
      } catch (error) {
        this.c.onError?.(error);
        text = `{${source}}`;
        dir = "auto";
      }
    }
    if (this.isolate && (this.dir !== "ltr" || dir !== "ltr")) {
      const open = dir === "ltr" ? LRI : dir === "rtl" ? RLI : FSI;
      this.t(open + text + PDI);
    } else this.t(text);
  }

  /** A markup placeholder. Option values are resolved raw values. */
  m(
    kind: "open" | "close" | "standalone",
    name: string,
    options?: Record<string, unknown>,
  ): void {
    const resolved: Record<string, unknown> = {};
    if (options) {
      for (const [key, value] of Object.entries(options)) {
        resolved[key] = typeof value === "object" && value !== null &&
            typeof value.valueOf === "function"
          ? value.valueOf()
          : value;
      }
    }
    this.parts.push(
      options ? { type: "markup", kind, name, options: resolved } : {
        type: "markup",
        kind,
        name,
      },
    );
  }
}

/** The plain-text form of parts: markup is dropped. */
export function plain(parts: MsgParts): Msg {
  let text = "";
  for (const part of parts) if (part.type === "text") text += part.value;
  return text as Msg;
}
