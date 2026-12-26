import { expect, test } from "vitest";
import { keyboardCovers, keyboardInset } from "./keyboard.ts";
import { toNativeTabs } from "./native-tabs.ts";
import { windowClassFor } from "./types.ts";

test("a keyboard needs a focused text field and a much shorter visual viewport", () => {
  expect(keyboardCovers(800, 500, true)).toBe(true);
  expect(keyboardCovers(800, 500, false)).toBe(false);
  expect(keyboardCovers(800, 760, true)).toBe(false);
});

test("the keyboard inset is the layout viewport below the visual one", () => {
  expect(keyboardInset(800, 460, 0)).toBe(340);
  // The browser panned the visual viewport down to the field.
  expect(keyboardInset(800, 460, 100)).toBe(240);
  // Android `adjustResize`: both viewports shrank.
  expect(keyboardInset(460, 460, 0)).toBe(0);
  expect(keyboardInset(800, 460.4, 0.2)).toBe(339);
});

test("window classes start at 600 and 840 px", () => {
  expect(windowClassFor(37.49)).toBe("compact");
  expect(windowClassFor(37.5)).toBe("medium");
  expect(windowClassFor(52.5)).toBe("expanded");
});

test("tab items become the native tab model", () => {
  const tabs = toNativeTabs([
    { id: "map", icon: "nav.map", label: { key: "x.map" } },
    { id: "chat", icon: "nav.chat", label: { key: "x.chat" }, badge: 3 },
    { id: "me", icon: "nav.me", label: { key: "x.me" }, badge: "dot" },
  ]);
  expect(tabs).toEqual([
    {
      id: "map",
      messageKey: "x.map",
      icon: "nav.map",
      badge: null,
      dot: false,
    },
    {
      id: "chat",
      messageKey: "x.chat",
      icon: "nav.chat",
      badge: 3,
      dot: false,
    },
    { id: "me", messageKey: "x.me", icon: "nav.me", badge: null, dot: true },
  ]);
});

test("a native tab label has to be a message reference", () => {
  expect(() =>
    toNativeTabs([{ id: "a", icon: "nav.map", label: "plain" as never }])
  ).toThrow(/message reference/);
});
