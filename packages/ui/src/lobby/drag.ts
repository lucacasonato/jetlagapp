// What dragging a player on the lobby board needs besides the pointer events
// themselves: when a press turns into a drag, which team is under the finger,
// and how fast the page scrolls near its edge. Pure, so the rules have tests;
// BoardPlayer and LobbyTeamBoard do the listening and the drawing.

import type { Destination } from "./board.ts";

/** How long a finger rests on a row before the row lifts. */
export const LONG_PRESS_MS = 250;
/** How far a mouse or a finger on the handle moves before the row lifts. */
export const DRAG_SLOP = 4;
/** How far a finger on the row moves before it is a scroll, not a hold. */
export const HOLD_SLOP = 8;
/** The distance from the edge of the scroller where auto-scroll starts. */
export const EDGE = 72;
/** The most auto-scroll moves the page in one frame. */
export const MAX_SCROLL = 18;

/**
 * How the press began. A mouse and a finger on the handle lift the row as
 * soon as they move (the handle does not scroll the page). A finger on the
 * rest of the row has to rest first, so that the page still scrolls.
 */
export type PressKind = "drag" | "hold";

export function pressKind(pointerType: string, onHandle: boolean): PressKind {
  return pointerType === "mouse" || onHandle ? "drag" : "hold";
}

export type PressStep = "wait" | "lift" | "cancel";

/** What a press does next, given how far it moved and how long it lasted. */
export function pressStep(
  kind: PressKind,
  travelled: number,
  elapsedMs: number,
): PressStep {
  if (kind === "drag") return travelled >= DRAG_SLOP ? "lift" : "wait";
  if (elapsedMs >= LONG_PRESS_MS) return "lift";
  return travelled > HOLD_SLOP ? "cancel" : "wait";
}

export interface Zone {
  readonly to: Destination;
  readonly rect: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
}

/** The drop zone under a point, if any. */
export function hitZone(
  zones: readonly Zone[],
  x: number,
  y: number,
): { readonly to: Destination } | undefined {
  const hit = zones.find(({ rect }) =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  );
  return hit === undefined ? undefined : { to: hit.to };
}

/**
 * How far to scroll this frame, in pixels: negative up, positive down, zero
 * away from the edges. It grows the closer the finger is to the edge.
 */
export function edgeScroll(
  y: number,
  top: number,
  bottom: number,
  edge: number = EDGE,
  max: number = MAX_SCROLL,
): number {
  if (y < top + edge) {
    return -Math.round(max * Math.min(1, (top + edge - y) / edge));
  }
  if (y > bottom - edge) {
    return Math.round(max * Math.min(1, (y - (bottom - edge)) / edge));
  }
  return 0;
}

/** The nearest ancestor that scrolls, or `null` for the page itself. */
export function scrollParent(element: HTMLElement): HTMLElement | null {
  for (
    let node = element.parentElement;
    node !== null;
    node = node.parentElement
  ) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    ) return node;
  }
  return null;
}
