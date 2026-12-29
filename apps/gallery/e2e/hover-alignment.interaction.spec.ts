import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Hover, press and focus feedback matches the shape of what it is on
// (04 §3.2). A row with a trailing button is one surface: the hover fills the
// row, the button's own highlight is a circle inside it, a press on the button
// is not a press of the row, and the focus ring of the main button follows the
// row's corners. These tests read geometry, so they hold in every engine.

const SIZE = [800, 900] as const;
const TOLERANCE = 0.75;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: SIZE },
  );
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("no box");
  return found;
}

type Box = Awaited<ReturnType<typeof box>>;

function expectSameBox(actual: Box, expected: Box): void {
  expect(Math.abs(actual.x - expected.x)).toBeLessThan(TOLERANCE);
  expect(Math.abs(actual.y - expected.y)).toBeLessThan(TOLERANCE);
  expect(Math.abs(actual.width - expected.width)).toBeLessThan(TOLERANCE);
  expect(Math.abs(actual.height - expected.height)).toBeLessThan(TOLERANCE);
}

function expectInside(inner: Box, outer: Box): void {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - TOLERANCE);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - TOLERANCE);
  expect(inner.x + inner.width).toBeLessThanOrEqual(
    outer.x + outer.width + TOLERANCE,
  );
  expect(inner.y + inner.height).toBeLessThanOrEqual(
    outer.y + outer.height + TOLERANCE,
  );
}

// The ring a person can see: drawn, and not the transparent one of a pointer.
const ringOf = (el: Element) => {
  const style = getComputedStyle(el);
  return style.outlineStyle !== "none" &&
      style.outlineColor !== "rgba(0, 0, 0, 0)"
    ? "solid"
    : "none";
};

test.describe("SplitRow", () => {
  test("the hover fills the whole row, under the trailing button", async ({ page }) => {
    await open(page, "foundations-splitrow--states");
    const row = page.locator(".wp-split-row").first();
    const rowLayer = row.locator(":scope > .wp-state-layer");
    const main = row.locator(":scope > .pressable");
    // The main button draws no feedback of its own: no second shape.
    await expect(main.locator(".wp-state-layer")).toHaveCount(0);

    await main.hover();
    await expect(rowLayer).toHaveAttribute("data-hover", "");
    expectSameBox(await box(rowLayer), await box(row));
    // The row reaches past the main button, to the end of the trailing one.
    const control = row.locator(".actions .pressable");
    expect((await box(rowLayer)).width).toBeGreaterThan(
      (await box(main)).width + (await box(control)).width / 2,
    );
  });

  test("the pointer on the trailing button keeps the row hovered, with a round highlight inside it", async ({ page }) => {
    await open(page, "foundations-splitrow--states");
    const row = page.locator(".wp-split-row").first();
    const control = row.locator(".actions .pressable");
    await control.hover();
    await expect(row.locator(":scope > .wp-state-layer")).toHaveAttribute(
      "data-hover",
      "",
    );
    const own = control.locator(".wp-state-layer");
    await expect(own).toHaveAttribute("data-hover", "");
    const circle = await box(own);
    expectInside(circle, await box(row));
    expect(Math.abs(circle.width - circle.height)).toBeLessThan(TOLERANCE);
    const radius = await own.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).borderTopLeftRadius)
    );
    expect(radius).toBeGreaterThanOrEqual(circle.width / 2 - TOLERANCE);
  });

  test("a press on the trailing button is not a press of the row", async ({ page }) => {
    await open(page, "foundations-splitrow--states");
    const row = page.locator(".wp-split-row").first();
    const control = row.locator(".actions .pressable");
    await control.hover();
    await page.mouse.down();
    await expect(control.locator(".wp-state-layer")).toHaveAttribute(
      "data-press",
      "",
    );
    await expect(row.locator(":scope > .wp-state-layer")).not.toHaveAttribute(
      "data-press",
      "",
    );
    await page.mouse.up();
  });

  test("iOS: a press highlights the whole row", async ({ page }) => {
    await open(page, "foundations-splitrow--states", { look: "ios" });
    const row = page.locator(".wp-split-row").first();
    const layer = row.locator(":scope > .wp-state-layer");
    await row.locator(":scope > .pressable").hover();
    await page.mouse.down();
    await expect(layer).toHaveAttribute("data-press", "");
    expectSameBox(await box(layer), await box(row));
    await page.mouse.up();
  });

  test("Android: the ripple is the row's, and the trailing button has its own", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "foundations-splitrow--states", { look: "android" });
    const row = page.locator(".wp-split-row").first();
    await row.locator(":scope > .pressable").hover();
    await page.mouse.down();
    await expect(row.locator(":scope > .wp-state-layer .wp-ripple"))
      .toHaveCount(1);
    await page.mouse.up();
    await expect(row.locator(".wp-ripple")).toHaveCount(0);

    await row.locator(".actions .pressable").hover();
    await page.mouse.down();
    await expect(row.locator(".actions .wp-ripple")).toHaveCount(1);
    await expect(row.locator(":scope > .wp-state-layer .wp-ripple"))
      .toHaveCount(0);
    await page.mouse.up();
  });

  test("the focus ring of the main button is the row's, to its corners", async ({ page }) => {
    await open(page, "foundations-splitrow--focus-on-the-row");
    const row = page.locator(".wp-split-row").first();
    const main = row.locator(":scope > .pressable");
    await expect(main).toBeFocused();
    expect(await row.evaluate(ringOf)).toBe("solid");
    expect(await main.evaluate(ringOf)).toBe("none");
    const radius = await row.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).borderTopLeftRadius)
    );
    expect(radius).toBeGreaterThan(0);
  });

  test("the focus ring of the trailing button is its own circle", async ({ page }) => {
    await open(page, "foundations-splitrow--focus-on-the-control");
    const row = page.locator(".wp-split-row").first();
    const control = row.locator(".actions .pressable");
    await expect(control).toBeFocused();
    expect(await control.evaluate(ringOf)).toBe("solid");
    expect(await row.evaluate(ringOf)).toBe("none");
  });

  test("the keyboard ring moves from the row to the button and back", async ({ page }) => {
    await open(page, "foundations-splitrow--states");
    const row = page.locator(".wp-split-row").first();
    const main = row.locator(":scope > .pressable");
    const control = row.locator(".actions .pressable");
    // A navigation key makes the next focus a keyboard focus: the ring shows.
    // (Safari does not Tab to buttons, so focus moves in script.)
    await page.keyboard.press("Escape");
    await main.focus();
    expect(await row.evaluate(ringOf)).toBe("solid");
    expect(await main.evaluate(ringOf)).toBe("none");
    await control.focus();
    expect(await row.evaluate(ringOf)).toBe("none");
    expect(await control.evaluate(ringOf)).toBe("solid");
  });
});

test.describe("Rows that use it", () => {
  test("the parts list: the hover is the row, one shape", async ({ page }) => {
    await open(page, "map-bordereditor--default");
    const row = page.locator("[data-part] .wp-split-row").first();
    await row.locator(":scope > .pressable").hover();
    const layer = row.locator(":scope > .wp-state-layer");
    await expect(layer).toHaveAttribute("data-hover", "");
    expectSameBox(
      await box(layer),
      await box(page.locator("[data-part]").first()),
    );
  });

  test("a list row with actions: the hover fills the row to its edges", async ({ page }) => {
    await open(page, "containers-list--row-with-actions");
    const row = page.locator("li.item").first();
    const layer = row.locator(".wp-split-row > .wp-state-layer");
    await row.locator(".wp-split-row > .pressable").hover();
    await expect(layer).toHaveAttribute("data-hover", "");
    expectSameBox(await box(layer), await box(row));
  });

  test("a chip with a remove button: its highlight is inside the chip", async ({ page }) => {
    await open(page, "display-chip--input-states");
    const chip = page.locator(".chip").first();
    const remove = chip.locator(".remove .pressable");
    await remove.hover();
    const own = remove.locator(".wp-state-layer");
    await expect(own).toHaveAttribute("data-hover", "");
    await expect(chip.locator(":scope > .wp-state-layer")).toHaveAttribute(
      "data-hover",
      "",
    );
    const circle = await box(own);
    expectInside(circle, await box(chip));
    expect(Math.abs(circle.width - circle.height)).toBeLessThan(TOLERANCE);
    // The drawn button is smaller than the 48 px target (its hit area is a
    // pseudo-element that reaches out), so the circle fits in a 32 px chip.
    expect((await box(remove)).width).toBeLessThan(48);
    await page.mouse.down();
    await expect(chip.locator(":scope > .wp-state-layer")).not.toHaveAttribute(
      "data-press",
      "",
    );
    await page.mouse.up();
  });

  test("a chip with a remove button rings as one shape", async ({ page }) => {
    await open(page, "display-chip--input-states");
    const chip = page.locator(".chip").nth(4);
    await expect(chip.locator(":scope > .pressable")).toBeFocused();
    expect(await chip.evaluate(ringOf)).toBe("solid");
    expect(await chip.locator(":scope > .pressable").evaluate(ringOf)).toBe(
      "none",
    );
  });

  test("the Material navigation bar: the hover is the pill behind the icon", async ({ page }) => {
    await open(page, "navigation-navigationbar--default", { look: "android" });
    const item = page.locator("nav .pressable").nth(1);
    const glyph = item.locator("span.glyph");
    const layer = glyph.locator(":scope > .wp-state-layer");
    await expect(item.locator(":scope > .wp-state-layer")).toHaveCount(0);
    // Over the label, not the icon: the whole item takes the pointer.
    const label = await box(item.locator(".text"));
    await page.mouse.move(
      label.x + label.width / 2,
      label.y + label.height / 2,
    );
    await expect(layer).toHaveAttribute("data-hover", "");
    expectSameBox(await box(layer), await box(glyph));
    const radius = await layer.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).borderTopLeftRadius)
    );
    expect(radius).toBeGreaterThanOrEqual(
      (await box(glyph)).height / 2 - TOLERANCE,
    );
    // The pill is the Material indicator: 64 x 32, fully rounded.
    const pill = await box(glyph);
    expect(Math.abs(pill.width - 64)).toBeLessThan(TOLERANCE);
    expect(Math.abs(pill.height - 32)).toBeLessThan(TOLERANCE);
  });

  test("the Material navigation bar: the press ripple is the pill's, with no rectangle around the item", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "navigation-navigationbar--default", { look: "android" });
    const item = page.locator("nav .pressable").nth(1);
    const glyph = item.locator("span.glyph");
    const label = await box(item.locator(".text"));
    await page.mouse.move(
      label.x + label.width / 2,
      label.y + label.height / 2,
    );
    await page.mouse.down();
    // The ripple grows inside the pill, and the item has none of its own.
    await expect(glyph.locator(".wp-ripple")).toHaveCount(1);
    await expect(item.locator(":scope > .wp-state-layer")).toHaveCount(0);
    await page.mouse.up();
  });

  test("the Material navigation bar: the focus ring is the pill's, with no rectangle around the item", async ({ page }) => {
    await open(page, "navigation-navigationbar--default", { look: "android" });
    const item = page.locator("nav .pressable").nth(1);
    await page.keyboard.press("Escape");
    await item.focus();
    expect(await item.locator("span.glyph").evaluate(ringOf)).toBe("solid");
    expect(await item.evaluate(ringOf)).toBe("none");
  });
});
