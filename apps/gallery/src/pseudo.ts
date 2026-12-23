// Pseudo-localization for the gallery demo. Only text is transformed:
// `{placeholders}` stay intact.
// TODO(I18N-01): replace with the pseudo-locales generated from the MF2 data
// model (05 §15.8).

const ACCENTS: Readonly<Record<string, string>> = {
  a: "á",
  b: "ƀ",
  c: "ç",
  d: "ð",
  e: "é",
  f: "ƒ",
  g: "ĝ",
  h: "ĥ",
  i: "í",
  j: "ĵ",
  k: "ķ",
  l: "ļ",
  m: "ɱ",
  n: "ñ",
  o: "ó",
  p: "þ",
  q: "ǫ",
  r: "ŕ",
  s: "š",
  t: "ţ",
  u: "û",
  v: "ṽ",
  w: "ŵ",
  x: "ẋ",
  y: "ý",
  z: "ž",
  A: "Á",
  B: "Ɓ",
  C: "Ç",
  D: "Ð",
  E: "É",
  F: "Ƒ",
  G: "Ĝ",
  H: "Ĥ",
  I: "Í",
  J: "Ĵ",
  K: "Ķ",
  L: "Ļ",
  M: "Ṁ",
  N: "Ñ",
  O: "Ó",
  P: "Þ",
  Q: "Ǫ",
  R: "Ŕ",
  S: "Š",
  T: "Ţ",
  U: "Û",
  V: "Ṽ",
  W: "Ŵ",
  X: "Ẋ",
  Y: "Ý",
  Z: "Ž",
};

const PLACEHOLDER = /(\{[^{}]*\})/;
const OPEN = "⟦";
const CLOSE = "⟧";
/** Right-to-left mark and override, then pop (Android's `ar-XB` shape). */
const RLM = "‏";
const RLO = "‮";
const PDF = "‬";

function accent(text: string): string {
  return Array.from(text, (char) => ACCENTS[char] ?? char).join("");
}

/** About 40% longer: pads with a word of tildes. */
function lengthen(text: string): string {
  const extra = Math.ceil(text.length * 0.4);
  return text + " " + "~".repeat(Math.max(1, extra - 1));
}

function transformText(text: string): string {
  return text.split(PLACEHOLDER)
    .map((part, index) => index % 2 === 1 ? part : accent(part))
    .join("");
}

/** `en-XA`: accented, 40% longer, bracketed. */
export function pseudoAccented(text: string): string {
  return `${OPEN}${lengthen(transformText(text))}${CLOSE}`;
}

/** `ar-XB`: the accented text forced right to left. */
export function pseudoMirrored(text: string): string {
  return `${RLM}${RLO}${transformText(text)}${PDF}${RLM}`;
}
