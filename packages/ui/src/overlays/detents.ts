// Sheet detents (04 §5.3): the heights a bottom sheet rests at, and where a
// drag ends up. Pure functions, so the snapping is tested without a browser.

/**
 * `tall` sits between half and most of the height, for a sheet that should
 * leave what it is about in sight above it (the reaction picker).
 */
export const DETENTS = [
  "peek",
  "fit",
  "medium",
  "tall",
  "large",
  "full",
] as const;
export type Detent = (typeof DETENTS)[number];

/** `size` of a sheet. `peek` is the collapsed bar and is not a size. */
export const SHEET_SIZES = ["fit", "medium", "large", "full"] as const;
export type SheetSize = (typeof SHEET_SIZES)[number];

/** Share of the available height each detent takes. */
export const DETENT_SHARE = {
  medium: 0.5,
  tall: 0.62,
  large: 0.85,
  full: 1,
} as const;

export interface Measures {
  /** Height of the area the sheet sits in. */
  readonly available: number;
  /** Height of the header: the sheet's height when peeked. */
  readonly header: number;
  /** Height of the header plus the content: the sheet's height when `fit`. */
  readonly content: number;
}

export interface DetentHeight {
  readonly detent: Detent;
  readonly height: number;
}

/**
 * The height of each requested detent, smallest first. `fit` never exceeds
 * the large detent, and detents that would repeat a height are dropped.
 */
export function detentHeights(
  detents: readonly Detent[],
  measures: Measures,
): DetentHeight[] {
  const large = measures.available * DETENT_SHARE.large;
  const heights = detents.map((detent): DetentHeight => {
    switch (detent) {
      case "peek":
        return { detent, height: Math.min(measures.header, large) };
      case "fit":
        return { detent, height: Math.min(measures.content, large) };
      default:
        return { detent, height: measures.available * DETENT_SHARE[detent] };
    }
  });
  heights.sort((a, b) => a.height - b.height);
  return heights.filter((entry, index) =>
    index === 0 || entry.height - heights[index - 1]!.height > 1
  );
}

/** Where a drag that ends at `height` with a given velocity should rest. */
export interface SnapInput {
  readonly heights: readonly DetentHeight[];
  /** Height of the sheet when the finger lifted. */
  readonly height: number;
  /** Pixels per millisecond, positive when the sheet is moving down. */
  readonly velocity: number;
  readonly dismissible: boolean;
}

export type SnapResult =
  | { readonly kind: "detent"; readonly detent: Detent }
  | { readonly kind: "dismiss" };

/** How far ahead the velocity carries the sheet, in milliseconds. */
const PROJECTION = 160;

export function snap(input: SnapInput): SnapResult {
  const { heights, height, velocity, dismissible } = input;
  const lowest = heights[0];
  if (lowest === undefined) return { kind: "dismiss" };
  const projected = height - velocity * PROJECTION;
  if (dismissible && projected < lowest.height * 0.5) {
    return { kind: "dismiss" };
  }
  let best = lowest;
  for (const entry of heights) {
    if (
      Math.abs(entry.height - projected) < Math.abs(best.height - projected)
    ) {
      best = entry;
    }
  }
  return { kind: "detent", detent: best.detent };
}

/** The detent a step up or down from `current` lands on, or `current`. */
export function stepDetent(
  heights: readonly DetentHeight[],
  current: Detent,
  direction: "up" | "down",
): Detent {
  const index = heights.findIndex((entry) => entry.detent === current);
  const at = index < 0 ? 0 : index;
  const next = heights[direction === "up" ? at + 1 : at - 1];
  return next?.detent ?? heights[at]?.detent ?? current;
}

/** The detents a sheet of this size rests at. */
export function defaultDetents(
  size: SheetSize,
  persistent: boolean,
): Detent[] {
  if (persistent) {
    return size === "fit" ? ["peek", "fit"] : ["peek", "medium", "large"];
  }
  switch (size) {
    case "fit":
      return ["fit"];
    case "medium":
      return ["medium", "large"];
    case "large":
      return ["large"];
    case "full":
      return ["full"];
  }
}
