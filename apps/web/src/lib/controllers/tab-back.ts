// Back from a tab (Android, 03 §1.1). The first tab of a bar is where the
// app starts: from any other tab, back goes there before it leaves the app,
// as a bottom navigation bar does on Android. A screen opened inside a tab
// (its stack) is asked first, so this only runs once nothing was left open.
//
// It replaces the tab's entry instead of adding one. Back never walks the
// tabs the person visited, which would loop between two of them.
import type { BackResult } from "@jetlag/ui";

export interface TabBack {
  /** Whether a back request would go to the first tab now. */
  wants(): boolean;
  /** Goes to the first tab if another one is selected. */
  back(): BackResult;
}

/**
 * `selected` is the tab on screen, `first` the one the bar starts on, and
 * `openFirst` goes to it without adding a history entry.
 */
export function tabBack(
  selected: () => string | undefined,
  first: () => string | undefined,
  openFirst: () => void,
): TabBack {
  const away = () => {
    const now = selected();
    return now !== undefined && first() !== undefined && now !== first();
  };
  return {
    wants: away,
    back() {
      if (!away()) return "default";
      openFirst();
      return "handled";
    },
  };
}
