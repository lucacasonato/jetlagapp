// Looks compiled messages up by key. Compiled catalog modules export one
// function per message (named from the key by `messageFunctionName`) and, for
// messages with markup, a `<name>$parts` function. A `Catalog` indexes the
// functions of one or more modules, so the UI can resolve a `MsgRef` at run
// time (04 §4.7).

import type { FormatContext, Msg, MsgParts, MsgRef } from "./types.ts";

type MessageFn = (args: never, c: FormatContext) => unknown;

/** Name of the function the compiler emits for a message key. */
export function messageFunctionName(key: string): string {
  const base = key.replace(/[^A-Za-z0-9_$]/g, "_");
  return /^[0-9]/.test(base) ? `_${base}` : base;
}

/** Any compiled catalog module (`import * as common from "…/common.ts"`). */
export type CatalogModule = Readonly<Record<string, unknown>>;

export class Catalog {
  readonly #text = new Map<string, MessageFn>();
  readonly #parts = new Map<string, MessageFn>();
  readonly #keys = new Map<string, string>();

  /**
   * `keys` lists the message keys the modules hold, as the modules' own
   * `MessageArgs` interface cannot be read at run time. The functions are
   * looked up from the modules by name.
   */
  constructor(
    modules: readonly CatalogModule[],
    keys: Iterable<string>,
  ) {
    for (const key of keys) {
      const name = messageFunctionName(key);
      for (const module of modules) {
        const text = module[name];
        if (typeof text !== "function") continue;
        this.#text.set(key, text as MessageFn);
        const parts = module[`${name}$parts`];
        if (typeof parts === "function") {
          this.#parts.set(key, parts as MessageFn);
        }
        this.#keys.set(key, name);
        break;
      }
    }
  }

  has(key: string): boolean {
    return this.#text.has(key);
  }

  keys(): IterableIterator<string> {
    return this.#keys.keys();
  }

  /**
   * The plain text of a message. A missing key gives `{key}`, the MF2
   * fallback form, and reports through `c.onError`.
   */
  text(ref: MsgRef, c: FormatContext): Msg {
    const fn = this.#text.get(ref.key);
    if (fn === undefined) return this.#missing(ref.key, c);
    return fn(this.#params(ref, c) as never, c) as Msg;
  }

  /** The parts of a message (text and markup). */
  parts(ref: MsgRef, c: FormatContext): MsgParts {
    const fn = this.#parts.get(ref.key);
    if (fn !== undefined) {
      return fn(this.#params(ref, c) as never, c) as MsgParts;
    }
    return [{ type: "text", value: this.text(ref, c) }];
  }

  /**
   * The params of a reference. A param that is itself a message reference
   * (`{ key: "unlock.component.rulebook" }`) is looked up and replaced by its
   * text, at any depth, so a message can name another message's text.
   */
  #params(ref: MsgRef, c: FormatContext): Readonly<Record<string, unknown>> {
    const params = ref.params ?? {};
    let out: Record<string, unknown> | undefined;
    for (const [name, value] of Object.entries(params)) {
      if (!isRef(value)) continue;
      out ??= { ...params };
      out[name] = this.text(value, c);
    }
    return out ?? params;
  }

  #missing(key: string, c: FormatContext): Msg {
    c.onError?.(new Error(`Missing message ${key}`));
    return `{${key}}` as Msg;
  }
}

function isRef(value: unknown): value is MsgRef {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return typeof (value as { key?: unknown }).key === "string" &&
    keys.every((k) => k === "key" || k === "params");
}
