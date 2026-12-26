import { expect, test } from "vitest";
import {
  focusWithoutRing,
  installFocusModality,
  isNavigationKey,
} from "./focus-modality.ts";

// A document with just what the script touches.
function fakeDocument() {
  const attributes = new Map<string, string>();
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const doc = {
    documentElement: {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      hasAttribute: (name: string) => attributes.has(name),
      setAttribute: (name: string, value: string) =>
        attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  const fire = (type: string, event: object = {}) => {
    for (const fn of listeners.get(type) ?? []) fn(event);
  };
  return {
    doc: doc as unknown as Document,
    attr: () => attributes.get("data-input"),
    fire,
    count: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
  };
}

const key = (name: string, extra: object = {}) => ({
  key: name,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...extra,
});

test("navigation keys count as keyboard use, typing does not", () => {
  expect(isNavigationKey(key("Tab"))).toBe(true);
  expect(isNavigationKey(key("ArrowDown"))).toBe(true);
  expect(isNavigationKey(key("a"))).toBe(false);
  expect(isNavigationKey(key("Tab", { altKey: true }))).toBe(false);
  expect(isNavigationKey(key("r", { metaKey: true }))).toBe(false);
});

test("the ring is hidden at first, after a click, and shown after Tab", () => {
  const page = fakeDocument();
  const stop = installFocusModality(page.doc);
  expect(page.attr()).toBe("pointer");

  page.fire("keydown", key("Tab"));
  expect(page.attr()).toBe("keyboard");
  page.fire("keydown", key("x"));
  expect(page.attr()).toBe("keyboard");

  page.fire("pointerdown");
  expect(page.attr()).toBe("pointer");
  // Typing into a field that was clicked keeps the ring hidden.
  page.fire("keydown", key("x"));
  expect(page.attr()).toBe("pointer");

  stop();
  expect(page.attr()).toBeUndefined();
  expect(page.count()).toBe(0);
});

test("two providers share one set of listeners until the last one stops", () => {
  const page = fakeDocument();
  const stopA = installFocusModality(page.doc);
  const stopB = installFocusModality(page.doc);
  const listeners = page.count();
  stopA();
  expect(page.count()).toBe(listeners);
  expect(page.attr()).toBe("pointer");
  stopB();
  expect(page.count()).toBe(0);
});

test("focus the app moves for the person shows no ring until they navigate", () => {
  const { doc, attr, fire } = fakeDocument();
  const stop = installFocusModality(doc);
  fire("keydown", {
    key: "Enter",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  });
  expect(attr()).toBe("keyboard");
  const options: unknown[] = [];
  const element = {
    ownerDocument: doc,
    focus: (o: unknown) => options.push(o),
  } as unknown as HTMLElement;
  focusWithoutRing(element);
  expect(attr()).toBe("pointer");
  expect(options).toEqual([{ focusVisible: false }]);
  fire("keydown", {
    key: "Tab",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  });
  expect(attr()).toBe("keyboard");
  stop();
});
