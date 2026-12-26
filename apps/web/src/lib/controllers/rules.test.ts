import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  articleTitles,
  chapterItems,
  chapterView,
  findChapter,
  lockOf,
} from "./rules.ts";
import { NOTHING } from "./unlocks.ts";

const imageUrl = (path: string) => `/img/${path}`;

const shared = JSON.parse(readFileSync(
  fileURLToPath(
    new URL("../../../../../content/en/rules/shared.json", import.meta.url),
  ),
  "utf8",
)) as Record<string, string>;

test("every chapter of the rulebook is listed in order", () => {
  expect(chapterItems(NOTHING).map((chapter) => chapter.id)).toEqual([
    "quickstart",
    "setting_up_your_map",
    "seeking",
    "hiding",
    "general_tips",
    "experimental_game_designs",
    "expansion_pack_1",
  ]);
});

test("a chapter's title is the message of the content file", () => {
  for (const chapter of chapterItems(NOTHING)) {
    expect(shared[chapter.title.key]).toBeTypeOf("string");
  }
});

test("quickstart is open, the rulebook needs the base game, the expansion its own", () => {
  const locks = (unlocks: Parameters<typeof lockOf>[1]) =>
    Object.fromEntries(
      chapterItems(unlocks).map((c) => [c.id, c.locked ?? null]),
    );
  expect(locks(NOTHING)).toEqual({
    quickstart: null,
    setting_up_your_map: "base",
    seeking: "base",
    hiding: "base",
    general_tips: "base",
    experimental_game_designs: "base",
    expansion_pack_1: "exp1",
  });
  expect(locks({ base: true, exp1: false })["hiding"]).toBeNull();
  expect(locks({ base: true, exp1: false })["expansion_pack_1"]).toBe("exp1");
  // The expansion alone does not open the rulebook.
  expect(locks({ base: false, exp1: true })["hiding"]).toBe("base");
  expect(locks({ base: true, exp1: true })["expansion_pack_1"]).toBeNull();
  expect(lockOf(findChapter("quickstart")!, NOTHING)).toBeUndefined();
});

test("a locked player still gets the titles of a chapter", () => {
  const titles = articleTitles(findChapter("hiding")!);
  expect(titles.length).toBeGreaterThan(3);
  expect(titles.every((title) => title.title.key.startsWith("rules.hiding.")))
    .toBe(true);
});

/** The params of the first message that has this key. */
function paramsOf(
  chapterId: string,
  key: string,
  units: "metric" | "imperial",
) {
  const view = chapterView(findChapter(chapterId)!, { units, imageUrl });
  const found: Record<string, unknown>[] = [];
  const visit = (text: { key: string; params?: unknown } | unknown) => {
    const ref = text as { key?: string; params?: Record<string, unknown> };
    if (ref.key === key && ref.params !== undefined) found.push(ref.params);
  };
  for (const article of view.articles) {
    for (const block of article.blocks) {
      if ("text" in block) visit(block.text);
      if (block.type === "list") block.items.forEach(visit);
    }
  }
  return found[0];
}

test("values are bound to the rules catalog, and paired ones are left to the units", () => {
  const key = "rules.quickstart.hiding_zones.p1";
  const metric = paramsOf("quickstart", key, "metric")!;
  const imperial = paramsOf("quickstart", key, "imperial")!;
  // The same paired values in both, so the reader's units pick the number.
  expect(metric).toEqual(imperial);
  expect(Object.keys(metric).length).toBeGreaterThan(0);
  expect(JSON.stringify(metric)).toContain("metric");
});

test("numbers printed per unit system follow the units", () => {
  const withPairedNumber = findChapter("setting_up_your_map")!;
  const metric = chapterView(withPairedNumber, { units: "metric", imageUrl });
  const imperial = chapterView(withPairedNumber, {
    units: "imperial",
    imageUrl,
  });
  expect(JSON.stringify(metric)).not.toEqual(JSON.stringify(imperial));
});

test("a game size keeps only the blocks of that size", () => {
  const chapter = findChapter("quickstart")!;
  const rows = (size?: "S" | "M" | "L") => {
    const view = chapterView(chapter, { units: "metric", size, imageUrl });
    const sizes = view.articles.find((a) => a.id === "choosing_a_game_size")!;
    const table = sizes.blocks.find((block) => block.type === "table");
    return table?.type === "table" ? table.rows.length : 0;
  };
  expect(rows()).toBe(3);
  expect(rows("S")).toBe(1);
  expect(rows("M")).toBe(1);
  expect(rows("L")).toBe(1);
});

test("images get their address from the caller, and a banner opens the map articles", () => {
  const view = chapterView(findChapter("seeking")!, {
    units: "metric",
    imageUrl,
  });
  const blocks = view.articles.flatMap((article) => article.blocks);
  const image = blocks.find((block) => block.type === "image");
  expect(image?.type === "image" && image.src).toMatch(
    /^\/img\/rules\/images\/.+\.png$/,
  );
  expect(blocks.some((block) => block.type === "banner")).toBe(true);
});

test("every chapter renders in every size and unit system", () => {
  for (const item of chapterItems(NOTHING)) {
    for (const units of ["metric", "imperial"] as const) {
      for (const size of [undefined, "S", "M", "L"] as const) {
        const view = chapterView(findChapter(item.id)!, {
          units,
          size,
          imageUrl,
        });
        expect(view.articles.length).toBe(item.articleCount);
      }
    }
  }
});
