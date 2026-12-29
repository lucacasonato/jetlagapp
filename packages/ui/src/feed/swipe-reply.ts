// Swipe to reply (phone looks), as in WhatsApp and Signal: a drag towards the
// end of the line moves the message with the finger, held back the further it
// goes, and shows a reply arrow. Past the threshold a tick plays once, and
// letting go there starts a reply; short of it the message springs back.
// Pure, so the gesture is tested without a browser.

/** Movement under this is still a tap or a long press. */
export const SWIPE_SLOP = 10;
/** How far the finger has to go to reply. */
export const SWIPE_THRESHOLD = 60;
/** The message never moves further than this, however far the finger goes. */
export const SWIPE_MAX = 96;

/**
 * Which way the gesture goes, decided once on its first movement past the
 * slop: `reply` for a drag towards the end of the line, `other` for anything
 * else (scrolling, a drag the other way), which the swipe then leaves alone.
 */
export type SwipeAxis = "pending" | "reply" | "other";

export interface SwipeState {
  readonly axis: SwipeAxis;
  /** The finger's distance towards the end of the line. */
  readonly distance: number;
  /** The threshold was passed during this gesture (the tick has played). */
  readonly ticked: boolean;
}

export const SWIPE_START: SwipeState = {
  axis: "pending",
  distance: 0,
  ticked: false,
};

/**
 * The gesture after the finger moved to `dx`, `dy` from where it went down
 * (`dx` positive towards the end of the line). `tick` is true on the one move
 * that first passes the threshold.
 */
export function swipeMove(
  state: SwipeState,
  dx: number,
  dy: number,
): { state: SwipeState; tick: boolean } {
  let axis = state.axis;
  if (axis === "pending") {
    if (Math.abs(dx) < SWIPE_SLOP && Math.abs(dy) < SWIPE_SLOP) {
      return { state, tick: false };
    }
    axis = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.5 ? "reply" : "other";
  }
  if (axis === "other") return { state: { ...state, axis }, tick: false };
  const distance = Math.max(0, dx);
  const tick = !state.ticked && distance >= SWIPE_THRESHOLD;
  return { state: { axis, distance, ticked: state.ticked || tick }, tick };
}

/** Whether letting go now starts a reply. */
export function swipeReplies(state: SwipeState): boolean {
  return state.axis === "reply" && state.distance >= SWIPE_THRESHOLD;
}

/**
 * How far the message moves for the finger's `distance`: nearly one to one
 * at first, then held back, approaching `SWIPE_MAX`.
 */
export function swipeOffset(distance: number): number {
  if (distance <= 0) return 0;
  return SWIPE_MAX * (1 - Math.exp(-distance / SWIPE_MAX));
}

/** How far the reply arrow has come in, 0 to 1: it is fully there at the threshold. */
export function swipeProgress(distance: number): number {
  return Math.min(1, Math.max(0, distance / SWIPE_THRESHOLD));
}
