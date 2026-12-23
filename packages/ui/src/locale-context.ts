import { getContext, setContext } from "svelte";

// TODO(DS-03): replaced by the messages provider (04 §4.7). Until the MF2
// runtime (I18N-01) is wired in, a provider only has to supply this shape.

export type Direction = "ltr" | "rtl";

export interface LocaleContext {
  /** BCP 47 tag, e.g. `en`, `ar`, `en-XA`. */
  readonly locale: string;
  readonly dir: Direction;
  /** Resolves a message key for the current locale. */
  t(key: string): string;
}

const KEY = Symbol("jetlag.locale");

export function setLocaleContext(value: LocaleContext): void {
  setContext(KEY, value);
}

export function getLocaleContext(): LocaleContext {
  const value = getContext<LocaleContext | undefined>(KEY);
  if (value === undefined) {
    throw new Error("No locale context: wrap the component in a provider.");
  }
  return value;
}
