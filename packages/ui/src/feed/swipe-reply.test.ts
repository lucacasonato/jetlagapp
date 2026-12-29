import { describe, expect, test } from "vitest";
import {
  SWIPE_MAX,
  SWIPE_SLOP,
  SWIPE_START,
  SWIPE_THRESHOLD,
  swipeMove,
  swipeOffset,
  swipeProgress,
  swipeReplies,
  type SwipeState,
} from "./swipe-reply.ts";

/** Runs moves from the start and returns the state and the ticks. */
function drag(
  ...moves: [number, number][]
): { state: SwipeState; ticks: number } {
  let state = SWIPE_START;
  let ticks = 0;
  for (const [dx, dy] of moves) {
    const next = swipeMove(state, dx, dy);
    state = next.state;
    if (next.tick) ticks++;
  }
  return { state, ticks };
}

describe("the axis is decided once, on the first movement past the slop", () => {
  test("small movements leave it open", () => {
    expect(drag([SWIPE_SLOP - 1, 3]).state.axis).toBe("pending");
  });

  test("a drag towards the end of the line is a swipe, and stays one", () => {
    const { state } = drag([20, 4], [40, 50]);
    expect(state.axis).toBe("reply");
    expect(state.distance).toBe(40);
  });

  test("a vertical or diagonal start is scrolling, and stays that", () => {
    expect(drag([4, 20]).state.axis).toBe("other");
    expect(drag([15, 12], [90, 12]).state.axis).toBe("other");
    expect(drag([4, 20], [90, 20]).state.distance).toBe(0);
  });

  test("a drag the other way is not a reply", () => {
    expect(drag([-30, 0]).state.axis).toBe("other");
  });

  test("going back past the start does not go negative", () => {
    expect(drag([20, 0], [-40, 0]).state.distance).toBe(0);
  });
});

describe("the threshold", () => {
  test("the tick plays once, on the move that passes it", () => {
    expect(drag([20, 0], [SWIPE_THRESHOLD - 1, 0]).ticks).toBe(0);
    expect(drag([20, 0], [SWIPE_THRESHOLD, 0]).ticks).toBe(1);
    expect(drag([20, 0], [80, 0], [30, 0], [90, 0]).ticks).toBe(1);
  });

  test("letting go past it replies, short of it springs back", () => {
    expect(swipeReplies(drag([20, 0], [SWIPE_THRESHOLD + 5, 0]).state)).toBe(
      true,
    );
    expect(swipeReplies(drag([20, 0], [SWIPE_THRESHOLD - 5, 0]).state)).toBe(
      false,
    );
    // Past it and back again: not a reply.
    expect(swipeReplies(drag([20, 0], [80, 0], [30, 0]).state)).toBe(false);
    expect(swipeReplies(drag([4, 80], [90, 80]).state)).toBe(false);
  });
});

describe("how the message moves", () => {
  test("nearly with the finger at first, then held back below the maximum", () => {
    expect(swipeOffset(0)).toBe(0);
    expect(swipeOffset(-20)).toBe(0);
    expect(swipeOffset(10)).toBeGreaterThan(9);
    expect(swipeOffset(SWIPE_THRESHOLD)).toBeLessThan(SWIPE_THRESHOLD);
    expect(swipeOffset(1000)).toBeLessThan(SWIPE_MAX);
    expect(swipeOffset(200)).toBeGreaterThan(swipeOffset(100));
  });

  test("the arrow comes in by the threshold", () => {
    expect(swipeProgress(0)).toBe(0);
    expect(swipeProgress(SWIPE_THRESHOLD / 2)).toBe(0.5);
    expect(swipeProgress(SWIPE_THRESHOLD * 2)).toBe(1);
  });
});
