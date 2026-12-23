// `Intl` object cache and locale direction.

import type { Dir } from "./types.ts";

const cache = new Map<string, unknown>();

/** One `Intl` formatter per (kind, locale, options). */
export function cached<T>(
  kind: string,
  locale: string,
  options: object,
  make: () => T,
): T {
  const key = `${kind}\0${locale}\0${JSON.stringify(options)}`;
  let value = cache.get(key) as T | undefined;
  if (value === undefined) {
    value = make();
    cache.set(key, value);
  }
  return value;
}

const RTL_SCRIPTS = "Adlm,Arab,Hebr,Mand,Nkoo,Rohg,Syrc,Thaa";

type TextInfoLocale = Intl.Locale & {
  getTextInfo?: () => { direction?: Dir };
  textInfo?: { direction?: Dir };
};

/** Text direction of a locale; `auto` when it can't be told. */
export function localeDir(locale: string | undefined): Dir {
  if (locale) {
    try {
      const l = new Intl.Locale(locale) as TextInfoLocale;
      const direction = (l.getTextInfo?.() ?? l.textInfo)?.direction;
      if (direction) return direction;
      const script = l.maximize().script;
      if (script) return RTL_SCRIPTS.includes(script) ? "rtl" : "ltr";
    } catch {
      // Falls through to `auto`.
    }
  }
  return "auto";
}
