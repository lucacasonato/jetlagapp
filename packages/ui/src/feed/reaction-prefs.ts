import { getContext, setContext } from "svelte";
import { isSingleEmoji, QUICK_REACTIONS } from "./emoji.ts";
import type { SkinTone } from "./emoji-data.ts";

// What the reaction pill and picker remember for one person on one device:
// the six default reactions, how often each emoji was used, and the skin
// tone. The model is pure; `ReactionPrefsStore` keeps it, saves it through a
// storage the app gives it, and tells the components when it changes.

/** The pill holds this many defaults. */
export const DEFAULT_REACTION_COUNT = 6;
/** How many used emoji are remembered. The least used go first. */
export const RECENT_LIMIT = 48;

export interface RecentUse {
  readonly emoji: string;
  readonly count: number;
  /** When it was last used, as a running number: higher is later. */
  readonly last: number;
}

export interface ReactionPrefs {
  readonly defaults: readonly string[];
  readonly recent: readonly RecentUse[];
  readonly tone: SkinTone;
}

export const INITIAL_PREFS: ReactionPrefs = {
  defaults: QUICK_REACTIONS,
  recent: [],
  tone: 0,
};

/**
 * Six different single emoji: the given ones in order, duplicates and
 * anything else dropped, then filled up from the built-in quick reactions.
 */
export function normaliseDefaults(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    if (out.length === DEFAULT_REACTION_COUNT) break;
    if (
      typeof item === "string" && isSingleEmoji(item) && !out.includes(item)
    ) {
      out.push(item);
    }
  }
  for (const item of QUICK_REACTIONS) {
    if (out.length === DEFAULT_REACTION_COUNT) break;
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

/**
 * Puts `emoji` in slot `index`. An emoji that is already a default trades
 * places with the one in that slot, so the six stay different.
 */
export function replaceDefault(
  defaults: readonly string[],
  index: number,
  emoji: string,
): string[] {
  const next = [...defaults];
  if (index < 0 || index >= next.length) return next;
  const at = next.indexOf(emoji);
  if (at >= 0) next[at] = next[index]!;
  next[index] = emoji;
  return next;
}

/** Counts one use of `emoji`. Keeps the `RECENT_LIMIT` most used. */
export function recordUse(prefs: ReactionPrefs, emoji: string): ReactionPrefs {
  const last = prefs.recent.reduce((max, use) => Math.max(max, use.last), 0) +
    1;
  const found = prefs.recent.find((use) => use.emoji === emoji);
  const others = prefs.recent.filter((use) => use.emoji !== emoji);
  const recent = [...others, { emoji, count: (found?.count ?? 0) + 1, last }]
    .toSorted(byUse)
    .slice(0, RECENT_LIMIT);
  return { ...prefs, recent };
}

/** Most used first, and of two used as often, the later. */
function byUse(a: RecentUse, b: RecentUse): number {
  return b.count - a.count || b.last - a.last;
}

/** The emoji used most, most first. */
export function frequentlyUsed(prefs: ReactionPrefs, limit = 14): string[] {
  return prefs.recent.toSorted(byUse).slice(0, limit).map((use) => use.emoji);
}

/** Reads saved prefs. Anything missing or malformed falls back to the default. */
export function parsePrefs(text: string | null | undefined): ReactionPrefs {
  if (text === null || text === undefined || text === "") return INITIAL_PREFS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return INITIAL_PREFS;
  }
  if (typeof raw !== "object" || raw === null) return INITIAL_PREFS;
  const record = raw as Record<string, unknown>;
  const defaults = Array.isArray(record["defaults"])
    ? normaliseDefaults(record["defaults"])
    : INITIAL_PREFS.defaults;
  const recent = Array.isArray(record["recent"])
    ? record["recent"].flatMap((item): RecentUse[] => {
      if (typeof item !== "object" || item === null) return [];
      const { emoji, count, last } = item as Record<string, unknown>;
      if (typeof emoji !== "string" || !isSingleEmoji(emoji)) return [];
      if (!Number.isInteger(count) || (count as number) < 1) return [];
      if (!Number.isInteger(last)) return [];
      return [{ emoji, count: count as number, last: last as number }];
    }).toSorted(byUse).slice(0, RECENT_LIMIT)
    : [];
  const tone = record["tone"];
  return {
    defaults,
    recent,
    tone: typeof tone === "number" && Number.isInteger(tone) && tone >= 0 &&
        tone <= 5
      ? tone as SkinTone
      : 0,
  };
}

export function serialisePrefs(prefs: ReactionPrefs): string {
  return JSON.stringify(prefs);
}

/** Where the prefs are kept. The app gives one per signed-in account. */
export interface PrefsStorage {
  read(): string | null | undefined;
  write(text: string): void;
}

type Listener = (prefs: ReactionPrefs) => void;

/** Holds the prefs, saves each change and tells the listeners. */
export class ReactionPrefsStore {
  #prefs: ReactionPrefs;
  #storage: PrefsStorage | undefined;
  readonly #listeners = new Set<Listener>();

  constructor(storage?: PrefsStorage) {
    this.#storage = storage;
    this.#prefs = parsePrefs(read(storage));
  }

  get value(): ReactionPrefs {
    return this.#prefs;
  }

  /** Switches to another account's storage and reads what it holds. */
  useStorage(storage: PrefsStorage | undefined): void {
    this.#storage = storage;
    this.#set(parsePrefs(read(storage)), false);
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** A reaction was added with `emoji`. */
  use(emoji: string): void {
    if (!isSingleEmoji(emoji)) return;
    this.#set(recordUse(this.#prefs, emoji));
  }

  setDefaults(defaults: readonly string[]): void {
    this.#set({ ...this.#prefs, defaults: normaliseDefaults(defaults) });
  }

  setTone(tone: SkinTone): void {
    this.#set({ ...this.#prefs, tone });
  }

  #set(prefs: ReactionPrefs, save = true): void {
    this.#prefs = prefs;
    if (save) {
      try {
        this.#storage?.write(serialisePrefs(prefs));
      } catch {
        // Storage is full or blocked: the prefs last until the page closes.
      }
    }
    for (const listener of [...this.#listeners]) listener(prefs);
  }
}

function read(storage: PrefsStorage | undefined): string | null | undefined {
  try {
    return storage?.read();
  } catch {
    return undefined;
  }
}

const KEY = Symbol("jetlag.reactionPrefs");
/** Outside a provider: one store for the page, kept in memory. */
let fallback: ReactionPrefsStore | undefined;

export function setReactionPrefsContext(store: ReactionPrefsStore): void {
  setContext(KEY, store);
}

/** The nearest provider's store, or the page's in-memory one. */
export function useReactionPrefs(): ReactionPrefsStore {
  return getContext<ReactionPrefsStore | undefined>(KEY) ??
    (fallback ??= new ReactionPrefsStore());
}
