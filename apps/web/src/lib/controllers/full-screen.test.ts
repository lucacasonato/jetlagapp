import { expect, test } from "vitest";
// From source: the package entry also loads components, which need built tokens.
import { FullScreenOverlays } from "../../../../../packages/ui/src/nav/full-screen.ts";
import { connectFullScreenTabBar } from "./full-screen.ts";

function shell(capabilities: string[]) {
  const calls: boolean[] = [];
  return {
    calls,
    port: {
      capabilities: new Set(capabilities),
      nav: { setTabBarHidden: (hidden: boolean) => void calls.push(hidden) },
    },
  };
}

test("the bar hides when the first overlay opens and returns after the last", () => {
  const overlays = new FullScreenOverlays();
  const { port, calls } = shell(["nav.v1"]);
  connectFullScreenTabBar(overlays, port);
  const pause = overlays.register();
  const dayStart = overlays.register();
  expect(calls).toEqual([true]);
  pause();
  expect(calls).toEqual([true]);
  dayStart();
  expect(calls).toEqual([true, false]);
});

test("an overlay that is already open hides the bar at once", () => {
  const overlays = new FullScreenOverlays();
  const release = overlays.register();
  const { port, calls } = shell(["nav.v1"]);
  connectFullScreenTabBar(overlays, port);
  expect(calls).toEqual([true]);
  release();
  expect(calls).toEqual([true, false]);
});

test("a shell without the native bar is left alone", () => {
  const overlays = new FullScreenOverlays();
  const { port, calls } = shell([]);
  connectFullScreenTabBar(overlays, port);
  overlays.register()();
  expect(calls).toEqual([]);
});

test("stopping gives the bar back and stops following", () => {
  const overlays = new FullScreenOverlays();
  const { port, calls } = shell(["nav.v1"]);
  const stop = connectFullScreenTabBar(overlays, port);
  overlays.register();
  stop();
  expect(calls).toEqual([true, false]);
  overlays.register();
  expect(calls).toEqual([true, false]);
});

test("a modal sheet hides the native bar and it returns when the sheet closes", () => {
  const overlays = new FullScreenOverlays();
  const { port, calls } = shell(["nav.v1"]);
  connectFullScreenTabBar(overlays, port);
  const sheet = overlays.registerModal();
  expect(calls).toEqual([true]);
  const dialog = overlays.registerModal();
  sheet();
  expect(calls).toEqual([true]);
  dialog();
  expect(calls).toEqual([true, false]);
});
