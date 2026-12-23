// Keyboard movement through a list of options, for the combobox pattern
// (SearchField suggestions, searchable Select).

import type { TextContent } from "../msg.ts";

export interface ListboxOption {
  readonly id: string;
  readonly label: TextContent;
  readonly disabled?: boolean;
}

/** An option the user can move to. `-1` means none is active. */
export function moveActive(active: number, count: number, key: string): number {
  if (count <= 0) return -1;
  switch (key) {
    case "ArrowDown":
      return active < 0 ? 0 : (active + 1) % count;
    case "ArrowUp":
      return active < 0 ? count - 1 : (active - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return active;
  }
}

/** The id of an option, derived from the listbox id. */
export function optionId(listboxId: string, index: number): string {
  return `${listboxId}-option-${index}`;
}

/** Options whose text contains the query, ignoring case and accents. */
export function filterOptions<T extends { readonly text: string }>(
  options: readonly T[],
  query: string,
): T[] {
  const needle = fold(query.trim());
  if (needle === "") return [...options];
  return options.filter((option) => fold(option.text).includes(needle));
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}
