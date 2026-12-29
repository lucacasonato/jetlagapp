import { afterEach, expect, test, vi } from "vitest";
import {
  currentGhost,
  GhostTrail,
  markPopArrival,
  setGhostSource,
  takePopArrival,
} from "./ghosts.ts";

afterEach(() => {
  takePopArrival();
  vi.useRealTimers();
});

/** A trail whose "screen on top" is whatever the test says it is. */
function trailWithScreen() {
  const top = { name: "" };
  const trail = new GhostTrail(() => ({
    node: { name: top.name } as unknown as HTMLElement,
    scroll: 0,
  }));
  /** Navigates from the screen on top to `to`, at history position `index`. */
  const go = (to: string, index: number, traversal = false) => {
    trail.leaving();
    top.name = to;
    trail.arrived(index, traversal);
  };
  const below = () =>
    (trail.below()?.node as unknown as { name: string } | undefined)?.name;
  const start = (name: string, index: number) => {
    top.name = name;
    trail.arrived(index, false);
  };
  return { trail, go, below, start };
}

test("the ghost is the entry before the current one", () => {
  const { go, below, start } = trailWithScreen();
  start("profile", 10);
  expect(below()).toBeUndefined();
  go("unlocks", 11);
  expect(below()).toBe("profile");
  go("unlock", 12);
  expect(below()).toBe("unlocks");
});

test("going back and pushing another screen does not leave a stale ghost", () => {
  // Profile, Unlocks, Unlock; back twice; then Settings straight from Profile.
  const { go, below, start } = trailWithScreen();
  start("profile", 10);
  go("unlocks", 11);
  go("unlock", 12);
  go("unlocks", 11, true);
  go("profile", 10, true);
  go("settings", 11);
  expect(below()).toBe("profile");
  go("unlock", 12);
  // Not the Unlocks screen from the old branch of the history.
  expect(below()).toBe("settings");
});

test("a replace keeps the entry below and drops the ghost of the replaced one", () => {
  const { go, below, start } = trailWithScreen();
  start("welcome", 3);
  go("sign-in", 4);
  go("profile", 4); // replaced: the entry below is still Welcome
  expect(below()).toBe("welcome");
  go("unlock", 5);
  expect(below()).toBe("profile");
});

test("a deep link has no ghost until a screen has been left", () => {
  const { go, below, start } = trailWithScreen();
  start("unlock", 1000);
  expect(below()).toBeUndefined();
  go("unlocks", 999, true);
  expect(below()).toBeUndefined();
  go("unlock", 1000, true);
  expect(below()).toBe("unlocks");
});

test("forward keeps the entries that are still ahead", () => {
  const { go, below, start } = trailWithScreen();
  start("a", 1);
  go("b", 2);
  go("c", 3);
  go("b", 2, true);
  go("a", 1, true);
  go("b", 2, true);
  expect(below()).toBe("a");
  go("c", 3, true);
  expect(below()).toBe("b");
});

test("a position the router cannot read forgets everything", () => {
  const { trail, go, below, start } = trailWithScreen();
  start("a", 1);
  go("b", 2);
  trail.arrived(undefined, false);
  expect(below()).toBeUndefined();
  go("c", 3);
  expect(below()).toBeUndefined();
});

test("a screen that could not be copied leaves no ghost", () => {
  const trail = new GhostTrail(() => undefined);
  trail.arrived(1, false);
  trail.leaving();
  trail.arrived(2, false);
  expect(trail.below()).toBeUndefined();
});

test("only the entries near the current one are kept", () => {
  const { go, below, start } = trailWithScreen();
  start("s0", 0);
  for (let i = 1; i <= 12; i++) go(`s${i}`, i);
  expect(below()).toBe("s11");
  // Eight entries and further back were let go: no ghost rather than a wrong one.
  for (let i = 11; i >= 1; i--) go(`s${i}`, i, true);
  expect(below()).toBeUndefined();
});

test("the source is what the host asks, until it is removed", () => {
  const ghost = { node: {} as HTMLElement, scroll: 1 };
  const stop = setGhostSource(() => ghost);
  expect(currentGhost()).toBe(ghost);
  stop();
  expect(currentGhost()).toBeUndefined();
});

test("a pop arrival is taken once and expires", () => {
  vi.useFakeTimers();
  expect(takePopArrival()).toBe(false);
  markPopArrival();
  expect(takePopArrival()).toBe(true);
  expect(takePopArrival()).toBe(false);
  markPopArrival();
  vi.advanceTimersByTime(2500);
  expect(takePopArrival()).toBe(false);
});

test("clearing forgets every copy, so the next account sees none of the last one's screens", () => {
  const { trail, go, below, start } = trailWithScreen();
  start("games", 0);
  go("game", 1);
  expect(below()).toBe("games");
  trail.clear();
  expect(below()).toBeUndefined();
  // Only screens left after the clear are kept.
  go("rules", 2);
  expect(below()).toBe("game");
  go("games", 1, true);
  expect(below()).toBeUndefined();
});
