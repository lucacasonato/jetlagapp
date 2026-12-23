// Pseudo-locales (05 §15.8), generated from the MF2 data model. Only text
// parts change. Placeholders, function options, variant keys and markup are
// kept, so plurals and formatting still work. The output is never committed.
//
//   en-XA  accented letters, about 40% longer, each pattern in ⟦…⟧
//   ar-XB  each text part forced right-to-left with bidi controls

import { type Model, parseMessage, stringifyMessage } from "messageformat";

export const PSEUDO_LOCALES = ["en-XA", "ar-XB"] as const;
export type PseudoLocale = (typeof PSEUDO_LOCALES)[number];

export function isPseudoLocale(locale: string): locale is PseudoLocale {
  return (PSEUDO_LOCALES as readonly string[]).includes(locale);
}

const ACCENTS: Readonly<Record<string, string>> = {
  A: "À",
  E: "É",
  I: "Î",
  O: "Ô",
  U: "Û",
  Y: "Ý",
  C: "Ç",
  N: "Ñ",
  S: "Š",
  Z: "Ž",
  a: "á",
  e: "é",
  i: "î",
  o: "ô",
  u: "û",
  y: "ý",
  c: "ç",
  n: "ñ",
  s: "š",
  z: "ž",
};
const FILLER = "lörém ípsüm dölör sít ámét ";

const RLM = "\u200F";
const RLO = "\u202E";
const PDF = "\u202C";

function accent(text: string): string {
  let out = "";
  for (const ch of text) {
    out += ACCENTS[ch] ?? ch;
  }
  return out;
}

function filler(length: number): string {
  let out = "";
  while (out.length < length) out += FILLER;
  return out.slice(0, length).trimEnd();
}

function transformPattern(pattern: Model.Pattern, locale: PseudoLocale): void {
  let length = 0;
  pattern.forEach((part, index) => {
    if (typeof part !== "string") return;
    length += part.length;
    if (locale === "en-XA") pattern[index] = accent(part);
    else if (part.trim() !== "") pattern[index] = RLO + part + PDF;
  });
  if (locale === "en-XA") {
    const extra = Math.ceil(length * 0.4);
    pattern.unshift("⟦");
    if (extra > 0) pattern.push(" " + filler(extra));
    pattern.push("⟧");
  } else {
    pattern.unshift(RLM);
  }
}

function transformMessage(message: Model.Message, locale: PseudoLocale): void {
  if (message.type === "message") transformPattern(message.pattern, locale);
  else {
    for (const variant of message.variants) {
      transformPattern(variant.value, locale);
    }
  }
}

/** The pseudo-localized form of one MF2 message source. */
export function pseudoMessage(source: string, locale: PseudoLocale): string {
  const message = parseMessage(source);
  transformMessage(message, locale);
  return stringifyMessage(message);
}

/** The pseudo-localized form of a catalog. `$schema` is dropped. */
export function pseudoCatalog(
  catalog: Readonly<Record<string, unknown>>,
  locale: PseudoLocale,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, source] of Object.entries(catalog)) {
    if (key === "$schema") continue;
    if (typeof source !== "string") {
      throw new Error(`${key}: message must be a string`);
    }
    out[key] = pseudoMessage(source, locale);
  }
  return out;
}
