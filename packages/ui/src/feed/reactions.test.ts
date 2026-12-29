import { readFileSync } from "node:fs";
import { isEmoji } from "@jetlag/rules";
import { describe, expect, test } from "vitest";
import {
  buildCatalog,
  EMOJI_CATEGORIES,
  loadEmojiCatalog,
  MAX_EMOJI_VERSION,
  type RawEmoji,
  searchEmoji,
  withTone,
} from "./emoji-data.ts";
import { QUICK_REACTIONS } from "./emoji.ts";
import {
  frequentlyUsed,
  INITIAL_PREFS,
  normaliseDefaults,
  parsePrefs,
  type PrefsStorage,
  ReactionPrefsStore,
  RECENT_LIMIT,
  recordUse,
  replaceDefault,
  serialisePrefs,
} from "./reaction-prefs.ts";

const raw = (
  emoji: string,
  label: string,
  group: number,
  order: number,
  extra: Partial<RawEmoji> = {},
): RawEmoji => ({ emoji, label, group, order, version: 1, ...extra });

const SAMPLE: RawEmoji[] = [
  raw("😂", "face with tears of joy", 0, 3, {
    tags: ["face", "joy", "laugh", "lol"],
  }),
  raw("😀", "grinning face", 0, 1, { tags: ["face", "grin"] }),
  raw("👍", "thumbs up", 1, 10, {
    tags: ["+1", "hand", "like", "yes"],
    skins: ["🏻", "🏼", "🏽", "🏾", "🏿"].map((tone, index) => ({
      emoji: `👍${tone}`,
      tone: index + 1,
    })),
  }),
  raw("🏻", "light skin tone", 2, 11),
  raw("🐶", "dog face", 3, 20, { tags: ["dog", "pet"] }),
  raw("🫠", "melting face", 0, 2, { version: 14 }),
  raw("🫨", "shaking face", 0, 4, { version: 15 }),
  raw("🫩", "face with bags under eyes", 0, 5, { version: 16 }),
  raw("🇨🇭", "flag: Switzerland", 9, 30, { tags: ["flag"] }),
  { emoji: "🇦", label: "regional indicator A", version: 2 },
];

describe("emoji catalog", () => {
  const catalog = buildCatalog(SAMPLE);
  const section = (category: string) =>
    catalog.sections.find((s) => s.category === category)!.emoji.map((e) =>
      e.emoji
    );

  test("sections in picker order; smileys and people together, in Unicode order", () => {
    expect(catalog.sections.map((s) => s.category)).toEqual([
      ...EMOJI_CATEGORIES,
    ]);
    expect(section("smileys")).toEqual(["😀", "🫠", "😂", "🫨", "👍"]);
    expect(section("animals")).toEqual(["🐶"]);
    expect(section("flags")).toEqual(["🇨🇭"]);
  });

  test("leaves out skin components, loose letters and emoji too new for most phones", () => {
    const all = catalog.sections.flatMap((s) => s.emoji.map((e) => e.emoji));
    expect(all).not.toContain("🏻");
    expect(all).not.toContain("🇦");
    expect(all).not.toContain("🫩");
    expect(buildCatalog(SAMPLE, 16).byEmoji.has("🫩")).toBe(true);
  });

  test("a tone is applied where the emoji has one", () => {
    const thumbs = catalog.byEmoji.get("👍")!;
    expect(withTone(thumbs, 0)).toBe("👍");
    expect(withTone(thumbs, 3)).toBe("👍🏽");
    expect(withTone(catalog.byEmoji.get("🐶")!, 3)).toBe("🐶");
    expect(catalog.byEmoji.get("👍🏿")).toBe(thumbs);
  });

  test("search: words start names or keywords, the name first", () => {
    const find = (query: string) =>
      searchEmoji(catalog, query).map((e) => e.emoji);
    expect(find("")).toEqual([]);
    expect(find("face")).toEqual(["😂", "😀", "🫠", "🫨", "🐶"]);
    expect(find("gri")).toEqual(["😀"]);
    expect(find("LOL")).toEqual(["😂"]);
    expect(find("like")).toEqual(["👍"]);
    expect(find("dog face")).toEqual(["🐶"]);
    expect(find("thumbs")).toEqual(["👍"]);
    expect(find("switz")).toEqual(["🇨🇭"]);
    expect(find("nothing here")).toEqual([]);
    expect(find("👍🏾")).toEqual(["👍"]);
    expect(searchEmoji(catalog, "face", 2)).toHaveLength(2);
  });

  test("the dataset is imported without a JSON import attribute", () => {
    // `vite dev` serves the file as a JavaScript module; with the attribute
    // the browser refuses it and the picker says the emoji did not load.
    const source = readFileSync(
      new URL("./emoji-data.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain('import("emojibase-data/en/data.json")');
    expect(source).not.toMatch(/data\.json"\s*,\s*\{\s*with/);
  });

  test("the real dataset: every emoji offered is one the server accepts", async () => {
    const real = await loadEmojiCatalog();
    const offered = real.sections.flatMap((s) =>
      s.emoji.flatMap((e) => [e.emoji, ...(e.tones ?? [])])
    );
    expect(offered.length).toBeGreaterThan(3000);
    expect(offered.filter((emoji) => !isEmoji(emoji))).toEqual([]);
    for (const quick of QUICK_REACTIONS) {
      expect(real.byEmoji.has(quick), quick).toBe(true);
    }
    expect(searchEmoji(real, "thumbs up")[0]?.emoji).toBe("👍");
    expect(searchEmoji(real, "heart").map((e) => e.emoji)).toContain("❤️");
    expect(MAX_EMOJI_VERSION).toBeLessThan(16);
    expect(await loadEmojiCatalog()).toBe(real);
  });
});

describe("default reactions", () => {
  test("six different emoji, filled up from the quick set", () => {
    expect(normaliseDefaults([])).toEqual(QUICK_REACTIONS);
    expect(normaliseDefaults(["❤️", "❤️", "nope", 3, "🙏"])).toEqual([
      "❤️",
      "🙏",
      ...QUICK_REACTIONS.slice(0, 4),
    ]);
    expect(
      normaliseDefaults(["1", "2", "😀", "😃", "😄", "😁", "😆", "😅", "🤣"]),
    )
      .toEqual(["😀", "😃", "😄", "😁", "😆", "😅"]);
  });

  test("replacing a slot with an emoji already there swaps them", () => {
    const base = ["👍", "😂", "😱", "🔥", "👀", "❌"];
    expect(replaceDefault(base, 0, "❤️")).toEqual([
      "❤️",
      "😂",
      "😱",
      "🔥",
      "👀",
      "❌",
    ]);
    expect(replaceDefault(base, 0, "🔥")).toEqual([
      "🔥",
      "😂",
      "😱",
      "👍",
      "👀",
      "❌",
    ]);
    expect(replaceDefault(base, 9, "❤️")).toEqual(base);
  });
});

describe("frequently used", () => {
  test("most used first, and the later of two used as often", () => {
    let prefs = INITIAL_PREFS;
    for (const emoji of ["🔥", "👍", "🔥", "😂", "👍", "🙏"]) {
      prefs = recordUse(prefs, emoji);
    }
    expect(frequentlyUsed(prefs)).toEqual(["👍", "🔥", "🙏", "😂"]);
    expect(frequentlyUsed(prefs, 2)).toEqual(["👍", "🔥"]);
  });

  test("keeps only the most used", () => {
    let prefs = recordUse(recordUse(INITIAL_PREFS, "👍"), "👍");
    const many = [...Array(RECENT_LIMIT + 5).keys()].map((i) =>
      String.fromCodePoint(0x1F600 + i)
    );
    for (const emoji of many) prefs = recordUse(prefs, emoji);
    expect(prefs.recent).toHaveLength(RECENT_LIMIT);
    expect(frequentlyUsed(prefs, 1)).toEqual(["👍"]);
    expect(frequentlyUsed(prefs, 2)[1]).toBe(many.at(-1));
  });
});

describe("saved prefs", () => {
  test("round trip, and anything broken falls back", () => {
    const prefs = recordUse({
      ...INITIAL_PREFS,
      tone: 2,
      defaults: normaliseDefaults(["❤️"]),
    }, "🔥");
    expect(parsePrefs(serialisePrefs(prefs))).toEqual(prefs);
    expect(parsePrefs(null)).toBe(INITIAL_PREFS);
    expect(parsePrefs("{")).toBe(INITIAL_PREFS);
    expect(parsePrefs("7")).toBe(INITIAL_PREFS);
    expect(
      parsePrefs(
        JSON.stringify({
          tone: 9,
          recent: [{ emoji: "x", count: 1, last: 1 }, {
            emoji: "👍",
            count: 0,
            last: 1,
          }],
        }),
      ),
    )
      .toEqual(INITIAL_PREFS);
  });

  test("the store saves each change, tells listeners and switches accounts", () => {
    const saved = new Map<string, string>();
    const storage = (key: string): PrefsStorage => ({
      read: () => saved.get(key),
      write: (text) => void saved.set(key, text),
    });
    const store = new ReactionPrefsStore(storage("a"));
    const seen: string[][] = [];
    const stop = store.subscribe((prefs) => seen.push(frequentlyUsed(prefs)));
    store.use("🔥");
    store.use("not an emoji");
    store.setDefaults(["❤️"]);
    store.setTone(4);
    expect(seen).toEqual([["🔥"], ["🔥"], ["🔥"]]);
    expect(parsePrefs(saved.get("a")).defaults[0]).toBe("❤️");
    expect(parsePrefs(saved.get("a")).tone).toBe(4);
    store.useStorage(storage("b"));
    expect(store.value).toEqual(INITIAL_PREFS);
    stop();
    store.use("👍");
    expect(seen).toHaveLength(4);
    expect(new ReactionPrefsStore(storage("a")).value.tone).toBe(4);
  });

  test("a storage that throws is not fatal", () => {
    const store = new ReactionPrefsStore({
      read: () => {
        throw new Error("blocked");
      },
      write: () => {
        throw new Error("full");
      },
    });
    store.use("🔥");
    expect(frequentlyUsed(store.value)).toEqual(["🔥"]);
  });
});
