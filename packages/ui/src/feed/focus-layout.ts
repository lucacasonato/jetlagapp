// Where the parts of a held message go (MessageFocus): the pill above the
// message, the actions below, all inside the safe area. The message stays
// where it was if everything fits around it, moves only as far as it must
// otherwise, and is cut short (with a fade) when it is taller than the room
// left. Pure, so it is tested without a browser.

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface FocusInput {
  /** The message's box in the layer. */
  readonly bubble: { readonly x: number; readonly y: number } & Size;
  /** The safe area's edges in the layer. */
  readonly safe: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  };
  readonly pill?: Size | undefined;
  readonly menu?: Size | undefined;
  /** A lower edge above the safe area's, such as a sheet's top. */
  readonly floor?: number | undefined;
  /** The viewer's own message: the pill and menu line up with its end. */
  readonly own: boolean;
  readonly rtl: boolean;
}

export interface FocusLayout {
  /** Where the message goes, and how much of it shows. */
  readonly bubble: { readonly y: number; readonly height: number };
  readonly pill?: { readonly x: number; readonly y: number } | undefined;
  readonly menu?: { readonly x: number; readonly y: number } | undefined;
}

/** Space between the parts, and kept from the edges. */
export const FOCUS_GAP = 8;
export const FOCUS_MARGIN = 12;
/** The least of a long message that shows. */
const MIN_BUBBLE = 64;

export function layoutFocus(input: FocusInput): FocusLayout {
  const { bubble, safe, pill, menu } = input;
  const top = safe.top + FOCUS_MARGIN;
  const bottom = Math.min(safe.bottom, input.floor ?? Infinity) - FOCUS_MARGIN;
  const above = pill === undefined ? 0 : pill.height + FOCUS_GAP;
  const below = menu === undefined ? 0 : menu.height + FOCUS_GAP;

  const room = bottom - top - above - below;
  const height = Math.max(
    Math.min(bubble.height, room),
    Math.min(bubble.height, MIN_BUBBLE),
  );
  const highest = top + above;
  const lowest = bottom - below - height;
  const y = lowest < highest
    ? highest
    : Math.min(Math.max(bubble.y, highest), lowest);

  // The end edge is the right in left-to-right text.
  const atEnd = input.own !== input.rtl;
  const align = (width: number): number => {
    const x = atEnd ? bubble.x + bubble.width - width : bubble.x;
    const max = safe.right - FOCUS_MARGIN - width;
    const min = safe.left + FOCUS_MARGIN;
    return Math.max(min, Math.min(x, max));
  };

  return {
    bubble: { y, height },
    pill: pill === undefined
      ? undefined
      : { x: align(pill.width), y: y - FOCUS_GAP - pill.height },
    menu: menu === undefined
      ? undefined
      : { x: align(menu.width), y: y + height + FOCUS_GAP },
  };
}
