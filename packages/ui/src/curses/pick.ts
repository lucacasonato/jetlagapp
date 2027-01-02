// What a PickList shows and how its search reads a name. Pure.
import type { IconName } from "@jetlag/tokens";
import type { TextContent } from "../msg.ts";

/** A section of a PickList: a heading with an icon over its lines. */
export interface PickGroup {
  readonly id: string;
  readonly label: TextContent;
  readonly icon?: IconName | undefined;
}

/** One line of a PickList. The label is the text the search reads. */
export interface PickOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: TextContent | undefined;
  /** At the end of the line: how far a station is. */
  readonly trailing?: TextContent | undefined;
  /** The options of one group are listed together, in the order given. */
  readonly group?: PickGroup | undefined;
}

/** The options split into their groups, in the order they first appear. */
export function groupPicks(
  options: readonly PickOption[],
): {
  readonly group: PickGroup | undefined;
  readonly options: readonly PickOption[];
}[] {
  const out: { group: PickGroup | undefined; options: PickOption[] }[] = [];
  for (const option of options) {
    const found = out.find((entry) => entry.group?.id === option.group?.id);
    if (found === undefined) {
      out.push({ group: option.group, options: [option] });
    } else found.options.push(option);
  }
  return out;
}

const fold = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The options whose label has every word of `query` in it, ignoring case and
 * accents. An empty query keeps all of them.
 */
export function filterPicks(
  options: readonly PickOption[],
  query: string,
): readonly PickOption[] {
  const words = fold(query).split(/\s+/).filter((w) => w !== "");
  if (words.length === 0) return options;
  return options.filter((option) => {
    const name = fold(option.label);
    return words.every((w) => name.includes(w));
  });
}
