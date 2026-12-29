import type { Locator } from "@playwright/test";

/** One element that can scroll: its box, its content and its overflow. */
export interface Scroller {
  readonly name: string;
  readonly overflow: string;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  /** Whether it has more to scroll than it shows. */
  readonly scrolls: boolean;
}

/**
 * Every element in `root` (itself included; pass `html` for the whole page)
 * that is a scroll container
 * with something to scroll: its computed overflow is `auto` or `scroll`, and
 * its `scrollHeight` is more than its `clientHeight`. A box that clips
 * (`hidden`, `clip`) is not one: a person cannot scroll it. A copy of a screen
 * left under another (`inert`) does not count.
 */
export async function scrollersIn(root: Locator): Promise<Scroller[]> {
  return await root.evaluate((element) => {
    const found: Scroller[] = [];
    const page = document.scrollingElement;
    const candidates: Element[] = [element, ...element.querySelectorAll("*")];
    for (const el of candidates) {
      if (el instanceof SVGElement || el.closest("[inert]") !== null) continue;
      const { overflowY } = getComputedStyle(el);
      // The page scrolls unless it is told not to.
      const scrollable = el === page
        ? overflowY !== "hidden" && overflowY !== "clip"
        : overflowY === "auto" || overflowY === "scroll";
      if (!scrollable) continue;
      const scrolls = el.scrollHeight > el.clientHeight + 1;
      if (!scrolls) continue;
      const id = el.getAttribute("data-testid") ??
        el.getAttribute("data-screen-id") ??
        (el.hasAttribute("data-stack-body") ? "stack-body" : "");
      found.push({
        name: `${el.tagName.toLowerCase()}${id === "" ? "" : `[${id}]`}`,
        overflow: overflowY,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrolls,
      });
    }
    return found;
  });
}
