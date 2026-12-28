import { expect, test } from "vitest";
import { reserveSidePanel, SIDE_PANEL_ATTRIBUTE } from "./side-panel.ts";

/** Just the attribute calls `reserveSidePanel` makes. */
function fakeHost(): Element & { value(): string | null } {
  const attributes = new Map<string, string>();
  return {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    value: () => attributes.get(SIDE_PANEL_ATTRIBUTE) ?? null,
  } as unknown as Element & { value(): string | null };
}

test("a panel reserves its room until it lets go", () => {
  const host = fakeHost();
  const release = reserveSidePanel(host, "open");
  expect(host.value()).toBe("open");
  release();
  expect(host.value()).toBeNull();
});

test("an open panel wins over a collapsed one on the same host", () => {
  const host = fakeHost();
  const collapsed = reserveSidePanel(host, "collapsed");
  expect(host.value()).toBe("collapsed");
  const open = reserveSidePanel(host, "open");
  expect(host.value()).toBe("open");
  open();
  expect(host.value()).toBe("collapsed");
  collapsed();
  expect(host.value()).toBeNull();
});
