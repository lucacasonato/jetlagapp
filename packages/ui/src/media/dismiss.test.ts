import { expect, test } from "vitest";
import {
  AT_REST,
  dismissDistance,
  dragLook,
  fadeOut,
  flightTo,
  landing,
  lockAxis,
  MIN_DRAG_SCALE,
  release,
  speed,
} from "./dismiss.ts";

test("a drag inside the slop claims nothing", () => {
  expect(lockAxis(3, 4)).toBe("none");
  expect(lockAxis(0, 0)).toBe("none");
});

test("the first movement past the slop decides the axis", () => {
  expect(lockAxis(2, 30)).toBe("vertical");
  expect(lockAxis(-2, -30)).toBe("vertical");
  expect(lockAxis(30, 2)).toBe("horizontal");
  expect(lockAxis(-30, 12)).toBe("horizontal");
  // A diagonal is the horizontal one at a tie, so a pager is never cut off.
  expect(lockAxis(20, 20)).toBe("horizontal");
});

test("the distance to close is a share of the height, kept in bounds", () => {
  expect(dismissDistance(100)).toBe(80);
  expect(dismissDistance(600)).toBe(90);
  expect(dismissDistance(5000)).toBe(160);
});

test("a drag that has not moved has not moved, scaled or faded the picture", () => {
  expect(dragLook(0, 0, 800)).toMatchObject({
    x: 0,
    y: 0,
    scale: 1,
    media: 1,
    backdrop: 1,
  });
});

test("the bars are hidden for the whole drag, and shown at rest", () => {
  expect(dragLook(0, 1, 800).chrome).toBe(0);
  expect(dragLook(0, 300, 800).chrome).toBe(0);
  expect(AT_REST.chrome).toBe(1);
});

test("the picture follows the finger and shrinks a little", () => {
  const look = dragLook(10, 200, 800);
  expect(look.x).toBe(10);
  expect(look.y).toBe(200);
  expect(look.scale).toBeLessThan(1);
  expect(look.scale).toBeGreaterThan(MIN_DRAG_SCALE);
});

test("the backdrop fades over half the height", () => {
  const look = dragLook(0, 100, 800);
  expect(look.backdrop).toBeCloseTo(0.75);
  const far = dragLook(0, 5000, 800);
  expect(far.backdrop).toBe(0);
  expect(far.scale).toBe(MIN_DRAG_SCALE);
});

test("dragging up looks like dragging down", () => {
  const up = dragLook(0, -200, 800);
  const down = dragLook(0, 200, 800);
  expect(up.scale).toBe(down.scale);
  expect(up.backdrop).toBe(down.backdrop);
});

test("with reduced motion the picture is not scaled", () => {
  expect(dragLook(0, 300, 800, true).scale).toBe(1);
  expect(dragLook(0, 300, 800, true).y).toBe(300);
});

test("the speed is measured over the last moments of the drag", () => {
  const samples = [
    { p: 0, t: 0 },
    { p: 10, t: 200 },
    { p: 40, t: 220 },
    { p: 100, t: 260 },
  ];
  // From t=160 on: 10 -> 100 over 60 ms is not in the window, 40 -> 100 over 40 ms is.
  expect(speed(samples)).toBeCloseTo(1.5);
  expect(speed([{ p: 100, t: 0 }, { p: 0, t: 50 }])).toBeCloseTo(-2);
});

test("too little time to say is no speed", () => {
  expect(speed([])).toBe(0);
  expect(speed([{ p: 0, t: 5 }])).toBe(0);
  expect(speed([{ p: 0, t: 0 }, { p: 500, t: 2 }])).toBe(0);
});

test("a drag past the distance closes, whichever way and however slowly", () => {
  expect(release(150, 0, 800)).toBe("dismiss");
  expect(release(-150, 0, 800)).toBe("dismiss");
});

test("a short, slow drag springs back", () => {
  expect(release(40, 0.1, 800)).toBe("restore");
  expect(release(-40, -0.1, 800)).toBe("restore");
});

test("a flick closes, in the direction it was dragged", () => {
  expect(release(50, 1, 800)).toBe("dismiss");
  expect(release(-50, -1, 800)).toBe("dismiss");
});

test("a drag that was turned back, or a twitch, does not close", () => {
  // Dragged down, flicked back up.
  expect(release(50, -1, 800)).toBe("restore");
  // Fast, but hardly moved.
  expect(release(5, 2, 800)).toBe("restore");
});

const viewport = { width: 390, height: 844 };

test("it lands on the thumbnail: centred on it, covering it", () => {
  // A 390x260 picture centred on (195, 400), dragged 150 down and shrunk to
  // 0.9: it is 351x234 on screen, centred on (195, 550).
  const media = { x: 19.5, y: 433, width: 351, height: 234 };
  const place = { x: 0, y: 150, scale: 0.9 };
  const thumb = { x: 20, y: 300, width: 100, height: 100 };
  const target = flightTo(media, place, thumb, viewport)!;
  // From its rest to the thumbnail's centre (70, 350).
  expect(target.x).toBeCloseTo(70 - 195);
  expect(target.y).toBeCloseTo(350 - 400);
  // Covers the thumbnail: the height of 260 is the limit, 100 / 260.
  expect(target.scale).toBeCloseTo(100 / 260);
});

test("with no thumbnail, or none on screen, there is no flight", () => {
  const media = { x: 0, y: 100, width: 390, height: 260 };
  expect(flightTo(media, AT_REST, undefined, viewport)).toBeUndefined();
  expect(
    flightTo(media, AT_REST, { x: 0, y: 0, width: 0, height: 50 }, viewport),
  ).toBeUndefined();
  expect(
    flightTo(media, AT_REST, { x: 0, y: 900, width: 50, height: 50 }, viewport),
  ).toBeUndefined();
  expect(
    flightTo(
      media,
      AT_REST,
      { x: -80, y: 10, width: 50, height: 50 },
      viewport,
    ),
  ).toBeUndefined();
});

test("a thumbnail that is partly on screen still counts", () => {
  const media = { x: 0, y: 100, width: 390, height: 260 };
  expect(
    flightTo(
      media,
      AT_REST,
      { x: 0, y: 820, width: 100, height: 100 },
      viewport,
    ),
  ).toBeDefined();
});

test("what leaves goes with no thumbnail and what lands fades out", () => {
  expect(fadeOut({ x: 4, y: 90, scale: 0.8 })).toMatchObject({
    x: 4,
    y: 90,
    media: 0,
    backdrop: 0,
    chrome: 0,
  });
  expect(landing({ x: 1, y: 2, scale: 0.3 })).toEqual({
    x: 1,
    y: 2,
    scale: 0.3,
    media: 0,
    backdrop: 0,
    chrome: 0,
  });
});
