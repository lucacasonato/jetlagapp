// The data of a search overlay (04 §5.2): what a result is, and the matching
// that the controllers behind a search share. Pure: no DOM, no state.

import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

/** One row of a search overlay. */
export interface SearchItem {
  /** What a pick reports. Not shown. */
  readonly id: string;
  readonly label: TextContent;
  /** A second line: where it is, how far. */
  readonly detail?: TextContent | undefined;
  /** Text at the end of the row, such as a distance. */
  readonly trailing?: TextContent | undefined;
  readonly icon?: IconName | undefined;
  /** The current choice: marked with a check. */
  readonly selected?: boolean | undefined;
  readonly disabled?: boolean | undefined;
}

/** A titled group of rows, such as "Nearest stations". */
export interface SearchSection {
  readonly id: string;
  readonly title?: TextContent | undefined;
  readonly items: readonly SearchItem[];
}

/** Whether the rows are there, on their way, or failed to come. */
export type SearchStatus = "ready" | "loading" | "error";

/** Text folded for matching: lower case, without accents. */
export function foldSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** The words of a query, folded. An empty query has none. */
export function searchWords(query: string): string[] {
  return foldSearch(query).split(/\s+/).filter((word) => word !== "");
}

/** Whether `text` has every word of `query` in it. An empty query matches. */
export function matchesSearch(text: string, query: string): boolean {
  const folded = foldSearch(text);
  return searchWords(query).every((word) => folded.includes(word));
}

/**
 * The entries whose text matches, those whose text starts with the query
 * first (a person types the start of a name), each group in its own order.
 */
export function searchText<T>(
  entries: readonly T[],
  textOf: (entry: T) => string,
  query: string,
): T[] {
  const words = searchWords(query);
  if (words.length === 0) return [...entries];
  const start = words.join(" ");
  const first: T[] = [];
  const rest: T[] = [];
  for (const entry of entries) {
    const folded = foldSearch(textOf(entry));
    if (!words.every((word) => folded.includes(word))) continue;
    if (folded.startsWith(start)) first.push(entry);
    else rest.push(entry);
  }
  return [...first, ...rest];
}

/** The rows of the sections, in order, as the arrow keys walk them. */
export function sectionItems(
  sections: readonly SearchSection[],
): SearchItem[] {
  return sections.flatMap((section) => [...section.items]);
}
