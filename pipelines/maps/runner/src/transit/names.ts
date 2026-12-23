// Name comparison for the stop merge (02 §1.6 step 3). Only used to decide
// whether two stops are one station; the shipped name is never normalized.

/** Words that say "this is a stop" in the languages of the first maps. */
const GENERIC_WORDS = new Set([
  "station",
  "stop",
  "bahnhof",
  "bf",
  "hbf",
  "haltestelle",
  "halt",
  "gare",
  "arret",
  "stazione",
  "fermata",
  "estacion",
  "parada",
  "estacao",
  "stasjon",
  "station.",
  "駅",
]);

/** Written-out forms of abbreviations that feeds and OSM use differently. */
const ABBREVIATIONS: Record<string, string> = { st: "saint", ste: "sainte" };

const PLATFORM_WORDS =
  "gleis|platform|plattform|quai|voie|bay|stand|bstg|steig|perron|track|spoor|binario|andén|anden|kante|pl|gl";

/**
 * `Gleis 3`, `Platform B`, `(Bstg A)`, `Stop B`, `Steig 2`: where on the stop,
 * not which stop. The designator is a number (with an optional letter) or one letter.
 */
const DESIGNATOR = "(?:[0-9]{1,3}[a-z]?|[a-z])";
const PLATFORM_SUFFIX = new RegExp(
  `(?:\\(\\s*(?:${PLATFORM_WORDS})\\.?\\s*${DESIGNATOR}\\s*\\)|\\b(?:${PLATFORM_WORDS}|stop)\\.?\\s*${DESIGNATOR})\\s*$`,
  "iu",
);

/** Casefolded, diacritics and punctuation removed, platform suffixes and generic words dropped. */
export function normalizeName(name: string): string {
  let text = name.normalize("NFKC").trim();
  // Twice: "Bahnhof (Gleis 3) Gleis 3" is rare, but one pass can expose another.
  // A name that is nothing but a platform designator stays as it is.
  for (let i = 0; i < 2; i++) {
    const shorter = text.replace(PLATFORM_SUFFIX, "").trim();
    if (shorter !== "") text = shorter;
  }
  text = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  text = text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // "Zürich HB" and "Zürich Hauptbahnhof" are not equal here; that is a name conflict for review.
  const words = text.split(" ")
    .filter((w) => w !== "" && !GENERIC_WORDS.has(w))
    .map((w) => ABBREVIATIONS[w] ?? w);
  const joined = words.join(" ");
  return joined === "" ? text : joined;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * 1 for equal normalized names, down to 0. An empty name is unknown and
 * compares as equal: unnamed platforms are matched by distance alone.
 */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (na === "" || nb === "") return 1;
  if (na === nb) return 1;
  return 1 - levenshtein(na, nb) / Math.max(na.length, nb.length);
}
