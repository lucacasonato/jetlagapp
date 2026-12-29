import type { Rect } from "./dismiss.ts";

// The feed's thumbnails mark themselves with `data-media-thumb`, the id of
// the file. The viewer's `origin` prop takes this lookup, so a swiped-away
// picture lands on the thumbnail it was opened from.

/** The attribute a thumbnail carries. */
export const THUMB_ATTRIBUTE = "data-media-thumb";

/** The box of the thumbnail of file `id` on screen, if there is one. */
export function thumbRect(id: string): Rect | undefined {
  if (typeof document === "undefined") return undefined;
  const element = [...document.querySelectorAll(`[${THUMB_ATTRIBUTE}]`)]
    .find((candidate) => candidate.getAttribute(THUMB_ATTRIBUTE) === id);
  if (element === undefined) return undefined;
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}
