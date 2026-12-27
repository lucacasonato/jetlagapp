// The Rules tab (03 §2.4, §1.1): the rulebook chapters from the content files,
// who may read them, and each article as blocks the rules view draws. Pure: no
// clients, no DOM. Texts stay message references. What depends on the game
// size or the unit system is bound here from `@jetlag/rules` (01 §0.6), so a
// rule text never carries a number of its own.
import type { Size, UnitSystem } from "@jetlag/rules";
import {
  type Args,
  type ArticlesFile,
  type Block,
  type Chapter,
  type ChapterAccess,
  resolveBinding,
} from "@jetlag/rules/articles";
import type { MsgRef } from "@jetlag/i18n";
import type { RulesBlock, RulesCell, SizeName } from "@jetlag/ui";
import articles from "../../../../../content/rules/articles.json";
import type { Unlocks } from "./unlocks.ts";

const FILE = articles as unknown as ArticlesFile;

/** A reference to a rule message. The keys come from the content files. */
function msg(key: string, params?: Record<string, unknown>): MsgRef {
  return params === undefined ? { key } : { key, params };
}

const SIZE_NAMES: Readonly<Record<Size, SizeName>> = {
  S: "small",
  M: "medium",
  L: "large",
};

export const SIZES: readonly Size[] = ["S", "M", "L"];

/** What a locked chapter needs. */
export type Need = "base" | "exp1";

export interface ChapterItem {
  readonly id: string;
  readonly title: MsgRef;
  readonly articleCount: number;
  /** `undefined`: the player may read it. */
  readonly locked?: Need;
  /** The chapter is open to everyone, whatever they have unlocked. */
  readonly open: boolean;
}

export interface ArticleView {
  readonly id: string;
  readonly title: MsgRef;
  readonly blocks: readonly RulesBlock[];
}

export interface ChapterView {
  readonly id: string;
  readonly title: MsgRef;
  readonly articles: readonly ArticleView[];
}

/** What a chapter needs before the player may read it outside a game. */
export function needOf(access: ChapterAccess): Need | undefined {
  switch (access) {
    case "open":
      return undefined;
    case "base":
      return "base";
    case "expansion":
      return "exp1";
  }
}

/** Why the chapter is locked for this player, or `undefined` when it is not. */
export function lockOf(chapter: Chapter, unlocks: Unlocks): Need | undefined {
  const need = needOf(chapter.access);
  return need === undefined || unlocks[need] ? undefined : need;
}

export function findChapter(id: string): Chapter | undefined {
  return FILE.chapters.find((chapter) => chapter.id === id);
}

/** Every chapter in the rulebook's order, with whether the player may read it. */
export function chapterItems(unlocks: Unlocks | undefined): ChapterItem[] {
  return FILE.chapters.map((chapter) => {
    // Until the unlocks are known, no chapter is marked either way.
    const locked = unlocks === undefined ? undefined : lockOf(chapter, unlocks);
    return {
      id: chapter.id,
      title: msg(chapter.title),
      articleCount: chapter.articles.length,
      open: chapter.access === "open",
      ...(locked === undefined ? {} : { locked }),
    };
  });
}

/** The titles of a chapter, which a locked player may still see. */
export function articleTitles(
  chapter: Chapter,
): { id: string; title: MsgRef }[] {
  return chapter.articles.map((article) => ({
    id: article.id,
    title: msg(article.title),
  }));
}

export interface RenderOptions {
  /** Only the blocks that apply to this size. Every block when absent. */
  readonly size?: Size | undefined;
  readonly units: UnitSystem;
  /** The address of a picture of `content/rules/articles.json`, by its path. */
  readonly imageUrl: (path: string) => string;
}

/** Messages that fill another message's argument: the catalog resolves them. */
function shared(key: string, units: UnitSystem): MsgRef {
  return msg(key, { units });
}

function paramsOf(
  args: Args | undefined,
  units: UnitSystem,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [name, binding] of Object.entries(args ?? {})) {
    params[name] = resolveBinding(binding, units, shared).value;
  }
  return params;
}

function text(
  key: string,
  args: Args | undefined,
  units: UnitSystem,
): MsgRef {
  return msg(key, paramsOf(args, units));
}

function applies(sizes: readonly Size[] | undefined, size: Size | undefined) {
  return size === undefined || sizes === undefined || sizes.includes(size);
}

function blockOf(block: Block, options: RenderOptions): RulesBlock | undefined {
  const { units, size } = options;
  if (!applies(block.sizes, size)) return undefined;
  switch (block.type) {
    case "p":
      return { type: "p", text: text(block.key, block.args, units) };
    case "heading":
      return { type: "heading", text: text(block.key, block.args, units) };
    case "list":
      return {
        type: "list",
        ordered: block.ordered,
        items: block.items.map((item) => text(item.key, item.args, units)),
      };
    case "table":
      return {
        type: "table",
        ...(block.head === undefined
          ? {}
          : { head: block.head.map((cell) => msg(cell.key)) }),
        rows: block.rows
          .filter((row) => applies(row.sizes, size))
          .map((row) =>
            row.cells.map((cell): RulesCell =>
              cell.type === "sizePill"
                ? { type: "size", size: SIZE_NAMES[cell.size] }
                : { type: "text", text: text(cell.key, cell.args, units) }
            )
          ),
      };
    case "image": {
      const image = FILE.images[block.id];
      if (image === undefined) throw new Error(`no image ${block.id}`);
      return {
        type: "image",
        src: options.imageUrl(image.path),
        alt: msg(block.alt),
      };
    }
    case "quote":
      return { type: "quote", items: block.items.map((item) => msg(item.key)) };
    case "banner":
      return { type: "banner", text: msg(block.key) };
  }
}

/** A chapter as blocks, for a game size and a unit system. */
export function chapterView(
  chapter: Chapter,
  options: RenderOptions,
): ChapterView {
  return {
    id: chapter.id,
    title: msg(chapter.title),
    articles: chapter.articles.map((article) => ({
      id: article.id,
      title: msg(article.title),
      blocks: article.blocks.flatMap((block) => {
        const done = blockOf(block, options);
        return done === undefined ? [] : [done];
      }),
    })),
  };
}
