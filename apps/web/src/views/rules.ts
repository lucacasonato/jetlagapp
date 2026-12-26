// What the Rules tab views take (V2-17). The controller
// (`lib/controllers/rules.ts`) makes them from the content files.
import type { RulesBlock, TextContent } from "@jetlag/ui";

/** What a locked chapter needs: the base game or the expansion. */
export type Need = "base" | "exp1";

export interface ChapterRow {
  readonly id: string;
  readonly title: TextContent;
  readonly articleCount: number;
  /** Set when the player may not read the chapter yet. */
  readonly locked?: Need | undefined;
  /** Open to everyone. */
  readonly open: boolean;
}

export interface ArticleRow {
  readonly id: string;
  readonly title: TextContent;
  /** Empty for a locked chapter: only the titles show. */
  readonly blocks: readonly RulesBlock[];
}

export type RuleUnits = "metric" | "imperial";
/** A game size, or every size at once. */
export type RuleSize = "all" | "S" | "M" | "L";
