// Anchored positioning for popovers, menus and tooltips (04 §5.3). Pure
// geometry: the caller measures the anchor, the floating box and the bounds
// (all in the same coordinate space) and applies the result. `start` and
// `end` are logical, so they swap in right-to-left text.

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const SIDES = ["top", "bottom", "start", "end"] as const;
export type Side = (typeof SIDES)[number];
export type Align = "start" | "center" | "end";

export interface Placement {
  readonly side: Side;
  readonly align: Align;
}

export interface PositionInput {
  readonly anchor: Box;
  readonly floating: Pick<Box, "width" | "height">;
  /** The box the floating element has to stay inside. */
  readonly bounds: Box;
  readonly placement: Placement;
  readonly rtl: boolean;
  /** Space between the anchor and the floating element. */
  readonly gap: number;
  /** Space kept between the floating element and the bounds. */
  readonly margin: number;
}

export interface PositionResult {
  readonly x: number;
  readonly y: number;
  /** The side used, which differs from the request after a flip. */
  readonly side: Side;
  /**
   * The height the floating box has on that side, inside the bounds. A box
   * taller than this is capped to it and scrolls inside.
   */
  readonly room: number;
}

const OPPOSITE: Record<Side, Side> = {
  top: "bottom",
  bottom: "top",
  start: "end",
  end: "start",
};

/** Parses `bottom-start`, `top`, `end-center` and the like. */
export function parsePlacement(text: string): Placement {
  const [side, align] = text.split("-");
  const found = SIDES.find((s) => s === side) ?? "bottom";
  const alignment: Align = align === "start" || align === "end"
    ? align
    : "center";
  return { side: found, align: alignment };
}

/** The physical side (`left` or `right`) a logical horizontal side means. */
function horizontal(side: "start" | "end", rtl: boolean): "left" | "right" {
  return (side === "start") !== rtl ? "left" : "right";
}

function place(
  input: PositionInput,
  side: Side,
): { x: number; y: number } {
  const { anchor, floating, gap, rtl } = input;
  const align = input.placement.align;
  if (side === "top" || side === "bottom") {
    const y = side === "bottom"
      ? anchor.y + anchor.height + gap
      : anchor.y - floating.height - gap;
    let x: number;
    if (align === "center") {
      x = anchor.x + (anchor.width - floating.width) / 2;
    } else {
      const edge = horizontal(align, rtl);
      x = edge === "left" ? anchor.x : anchor.x + anchor.width - floating.width;
    }
    return { x, y };
  }
  const left = horizontal(side, rtl) === "left";
  const x = left
    ? anchor.x - floating.width - gap
    : anchor.x + anchor.width + gap;
  let y: number;
  if (align === "center") {
    y = anchor.y + (anchor.height - floating.height) / 2;
  } else {
    y = align === "start"
      ? anchor.y
      : anchor.y + anchor.height - floating.height;
  }
  return { x, y };
}

/** How far the box at `at` sticks out of the bounds along the main axis. */
function overflow(
  input: PositionInput,
  side: Side,
  at: { x: number; y: number },
): number {
  const { bounds, floating, margin } = input;
  if (side === "top") return Math.max(0, bounds.y + margin - at.y);
  if (side === "bottom") {
    return Math.max(
      0,
      at.y + floating.height - (bounds.y + bounds.height - margin),
    );
  }
  const left = horizontal(side, input.rtl) === "left";
  if (left) return Math.max(0, bounds.x + margin - at.x);
  return Math.max(
    0,
    at.x + floating.width - (bounds.x + bounds.width - margin),
  );
}

function clamp(value: number, min: number, max: number): number {
  // A box larger than the bounds sticks to the start edge.
  return Math.max(min, Math.min(value, Math.max(min, max)));
}

/**
 * Places the floating box on the requested side, flips to the opposite side
 * when it would overflow there and fits better, and clamps the cross axis
 * inside the bounds.
 */
export function computePosition(input: PositionInput): PositionResult {
  const wanted = input.placement.side;
  const first = place(input, wanted);
  let side = wanted;
  let at = first;
  if (overflow(input, wanted, first) > 0) {
    const flipped = OPPOSITE[wanted];
    const other = place(input, flipped);
    if (overflow(input, flipped, other) < overflow(input, wanted, first)) {
      side = flipped;
      at = other;
    }
  }
  const { bounds, floating, margin } = input;
  const minX = bounds.x + margin;
  const maxX = bounds.x + bounds.width - margin - floating.width;
  const minY = bounds.y + margin;
  const maxY = bounds.y + bounds.height - margin - floating.height;
  return {
    x: clamp(at.x, minX, maxX),
    y: clamp(at.y, minY, maxY),
    side,
    room: Math.max(0, roomOn(input, side)),
  };
}

/** The height free for the floating box on `side`, between anchor and bounds. */
function roomOn(input: PositionInput, side: Side): number {
  const { anchor, bounds, gap, margin } = input;
  if (side === "bottom") {
    return bounds.y + bounds.height - margin - (anchor.y + anchor.height + gap);
  }
  if (side === "top") return anchor.y - gap - (bounds.y + margin);
  return bounds.height - 2 * margin;
}
