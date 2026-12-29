// The emoji the full reaction picker offers: Unicode's list from
// `emojibase-data` (pinned), loaded on first use so it is not part of the first
// load. The glyphs are the system's own. Pure functions turn the dataset into
// the picker's sections and search it, so both are tested without a browser.

/** The picker's sections, in order. Smileys and people are one, as on phones. */
export const EMOJI_CATEGORIES = [
  "smileys",
  "animals",
  "food",
  "activities",
  "travel",
  "objects",
  "symbols",
  "flags",
] as const;
export type EmojiCategory = (typeof EMOJI_CATEGORIES)[number];

/** A skin tone: 0 is the default yellow, 1 to 5 light to dark. */
export type SkinTone = 0 | 1 | 2 | 3 | 4 | 5;
export const SKIN_TONES: readonly SkinTone[] = [0, 1, 2, 3, 4, 5];

export interface EmojiEntry {
  /** The emoji without a skin tone. */
  readonly emoji: string;
  /** Its CLDR name, in English. */
  readonly label: string;
  /** Lower-case words to search: the name's words and the CLDR keywords. */
  readonly terms: readonly string[];
  readonly category: EmojiCategory;
  /** The five toned forms, light to dark, when it has them. */
  readonly tones?: readonly string[] | undefined;
}

export interface EmojiSection {
  readonly category: EmojiCategory;
  readonly emoji: readonly EmojiEntry[];
}

export interface EmojiCatalog {
  readonly sections: readonly EmojiSection[];
  /** Every entry by its emoji and by each toned form. */
  readonly byEmoji: ReadonlyMap<string, EmojiEntry>;
}

/** One record of `emojibase-data/<locale>/data.json`, the fields we read. */
export interface RawEmoji {
  readonly emoji: string;
  readonly label: string;
  readonly group?: number | undefined;
  readonly order?: number | undefined;
  readonly version: number;
  readonly tags?: readonly string[] | undefined;
  readonly skins?:
    | readonly { readonly emoji: string; readonly tone?: unknown }[]
    | undefined;
}

/**
 * The newest emoji version offered. Newer emoji show as empty boxes on the
 * phones many players still carry (Emoji 15.1: iOS 17.4, Android 15).
 */
export const MAX_EMOJI_VERSION = 15.1;

/** emojibase groups. 2 is the skin and hair components, which are not emoji to send. */
const GROUPS: Readonly<Record<number, EmojiCategory>> = {
  0: "smileys",
  1: "smileys",
  3: "animals",
  4: "food",
  5: "travel",
  6: "activities",
  7: "objects",
  8: "symbols",
  9: "flags",
};

const words = (text: string): string[] =>
  text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");

/** Builds the sections from the raw dataset. Order is Unicode's. */
export function buildCatalog(
  raw: readonly RawEmoji[],
  maxVersion = MAX_EMOJI_VERSION,
): EmojiCatalog {
  const sorted = raw
    .filter((entry) =>
      entry.group !== undefined && GROUPS[entry.group] !== undefined &&
      entry.version <= maxVersion
    )
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const lists = new Map<EmojiCategory, EmojiEntry[]>(
    EMOJI_CATEGORIES.map((category) => [category, []]),
  );
  const byEmoji = new Map<string, EmojiEntry>();
  for (const entry of sorted) {
    const tones = entry.skins
      ?.filter((skin) => typeof skin.tone === "number")
      .map((skin) => skin.emoji);
    const item: EmojiEntry = {
      emoji: entry.emoji,
      label: entry.label,
      terms: [
        ...new Set([
          ...words(entry.label),
          ...(entry.tags ?? []).flatMap(words),
        ]),
      ],
      category: GROUPS[entry.group!]!,
      tones: tones !== undefined && tones.length === 5 ? tones : undefined,
    };
    lists.get(item.category)!.push(item);
    byEmoji.set(item.emoji, item);
    for (const toned of item.tones ?? []) byEmoji.set(toned, item);
  }
  return {
    sections: EMOJI_CATEGORIES.map((category) => ({
      category,
      emoji: lists.get(category)!,
    })),
    byEmoji,
  };
}

/** The form of `entry` in the viewer's tone, or the plain one. */
export function withTone(entry: EmojiEntry, tone: SkinTone): string {
  return tone === 0 ? entry.emoji : entry.tones?.[tone - 1] ?? entry.emoji;
}

/**
 * The entries that match `query`, best first: every word of the query must
 * start a word of the name or a keyword. A name that starts with the query
 * ranks first, then a whole-word match of the name, then keywords. A query
 * that is itself an emoji finds that emoji.
 */
export function searchEmoji(
  catalog: EmojiCatalog,
  query: string,
  limit = 120,
): EmojiEntry[] {
  const trimmed = query.trim();
  if (trimmed === "") return [];
  const exact = catalog.byEmoji.get(trimmed);
  if (exact !== undefined) return [exact];
  const parts = words(trimmed);
  if (parts.length === 0) return [];
  const scored: { entry: EmojiEntry; score: number; index: number }[] = [];
  let index = 0;
  for (const section of catalog.sections) {
    for (const entry of section.emoji) {
      index++;
      if (
        !parts.every((part) =>
          entry.terms.some((term) => term.startsWith(part))
        )
      ) {
        continue;
      }
      const name = entry.label.toLowerCase();
      const nameWords = words(name);
      const score = name.startsWith(trimmed.toLowerCase())
        ? 0
        : parts.every((part) => nameWords.some((word) => word.startsWith(part)))
        ? 1
        : 2;
      scored.push({ entry, score, index });
    }
  }
  return scored
    .toSorted((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, limit)
    .map((hit) => hit.entry);
}

let loading: Promise<EmojiCatalog> | undefined;

/**
 * The catalog, fetched once. The dataset is a chunk of its own, so the first
 * load does not carry it. A failed load is not kept, so the next try fetches
 * again.
 */
export function loadEmojiCatalog(): Promise<EmojiCatalog> {
  // No `with { type: "json" }`: Vite dev serves the file as a JavaScript
  // module, which a JSON import attribute makes the browser refuse.
  loading ??= import("emojibase-data/en/data.json")
    .then((module) =>
      buildCatalog(module.default as unknown as readonly RawEmoji[])
    )
    .catch((error: unknown) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
