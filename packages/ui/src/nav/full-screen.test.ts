import { expect, test } from "vitest";
import { FullScreenOverlays } from "./full-screen.ts";

test("nothing is open at first", () => {
  const overlays = new FullScreenOverlays();
  expect(overlays.count).toBe(0);
  expect(overlays.active).toBe(false);
});

test("one open overlay makes it active until it is released", () => {
  const overlays = new FullScreenOverlays();
  const release = overlays.register();
  expect(overlays.count).toBe(1);
  expect(overlays.active).toBe(true);
  release();
  expect(overlays.count).toBe(0);
  expect(overlays.active).toBe(false);
});

test("overlapping overlays keep it active until the last one is released", () => {
  const overlays = new FullScreenOverlays();
  const first = overlays.register();
  const second = overlays.register();
  expect(overlays.count).toBe(2);
  first();
  expect(overlays.active).toBe(true);
  second();
  expect(overlays.active).toBe(false);
});

test("a release counts once however often it is called", () => {
  const overlays = new FullScreenOverlays();
  const first = overlays.register();
  const second = overlays.register();
  first();
  first();
  first();
  expect(overlays.count).toBe(1);
  expect(overlays.active).toBe(true);
  second();
  expect(overlays.count).toBe(0);
});

test("listeners hear only the changes between active and not", () => {
  const overlays = new FullScreenOverlays();
  const heard: boolean[] = [];
  const stop = overlays.onActiveChange((active) => heard.push(active));
  const first = overlays.register();
  const second = overlays.register();
  first();
  second();
  expect(heard).toEqual([true, false]);
  stop();
  overlays.register();
  expect(heard).toEqual([true, false]);
});

test("a listener that unsubscribes while being called does not break the others", () => {
  const overlays = new FullScreenOverlays();
  const heard: string[] = [];
  const stopFirst = overlays.onActiveChange(() => {
    heard.push("first");
    stopFirst();
  });
  overlays.onActiveChange(() => heard.push("second"));
  const release = overlays.register();
  release();
  expect(heard).toEqual(["first", "second", "second"]);
});

test("a blocking takeover asks every transient layer to close", () => {
  const overlays = new FullScreenOverlays();
  const closed: string[] = [];
  const stopMenu = overlays.onDismissTransients(() => closed.push("menu"));
  overlays.onDismissTransients(() => closed.push("sheet"));
  overlays.dismissTransients();
  expect(closed).toEqual(["menu", "sheet"]);
  stopMenu();
  overlays.dismissTransients();
  expect(closed).toEqual(["menu", "sheet", "sheet"]);
});

test("asking transients to close does not count as an open overlay", () => {
  const overlays = new FullScreenOverlays();
  overlays.dismissTransients();
  expect(overlays.count).toBe(0);
});

test("a modal layer hides the bottom bar but is not a full-screen overlay", () => {
  const overlays = new FullScreenOverlays();
  const heard: boolean[] = [];
  const stop = overlays.onBottomBarChange((hidden) => heard.push(hidden));
  const fullScreen: boolean[] = [];
  overlays.onActiveChange((active) => fullScreen.push(active));
  const sheet = overlays.registerModal();
  expect(overlays.bottomBarHidden).toBe(true);
  expect(overlays.active).toBe(false);
  sheet();
  expect(overlays.bottomBarHidden).toBe(false);
  expect(heard).toEqual([true, false]);
  expect(fullScreen).toEqual([]);
  stop();
});

test("the bar returns only when the last modal layer and overlay are gone", () => {
  const overlays = new FullScreenOverlays();
  const heard: boolean[] = [];
  overlays.onBottomBarChange((hidden) => heard.push(hidden));
  const sheet = overlays.registerModal();
  const viewer = overlays.register();
  const dialog = overlays.registerModal();
  sheet();
  sheet();
  expect(overlays.bottomBarHidden).toBe(true);
  viewer();
  expect(overlays.bottomBarHidden).toBe(true);
  dialog();
  expect(overlays.bottomBarHidden).toBe(false);
  expect(heard).toEqual([true, false]);
});
