import { expect, type Locator, type Page, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// A modal layer (a sheet, a dialog) covers the bottom bar: on iOS a sheet is
// presented over the tab bar, on Android a modal bottom sheet covers the
// navigation bar with its scrim, on the web a dialog covers the page. So while
// one is open the bar is out of the picture and takes no press, and the
// layer's last row can be reached and pressed. `E2E_SHOTS_DIR` also writes
// pictures of the open sheet, at a phone width in both looks and both themes.

const PHONE = [390, 844] as const;
const SHOTS = process.env["E2E_SHOTS_DIR"];

const LOOKS = ["ios", "android"] as const;
const THEMES = ["light", "dark"] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals>,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals, viewport: PHONE },
  );
}

/** What is at the middle of `target` on the page, and whether it is the target or inside it. */
async function topIsIn(target: Locator, within: Locator): Promise<boolean> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("no box to hit-test");
  const inside = await within.evaluateHandle((element) => element);
  return await target.page().evaluate(
    ({ x, y, root }) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (root as Element).contains(hit);
    },
    {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      root: inside,
    },
  );
}

/**
 * The bottom bar is not shown and takes no press: none of its tabs has a
 * hittable point. `bar` is where it was drawn, read while it is still in the
 * page (a hidden element keeps its box).
 */
async function expectBarOut(
  bar: Locator,
  tabs: Locator,
): Promise<void> {
  const count = await tabs.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index++) {
    expect(await topIsIn(tabs.nth(index), bar)).toBe(false);
  }
}

/** The element is fully in the viewport and is what a press at its middle reaches. */
async function expectReachable(page: Page, row: Locator): Promise<void> {
  await row.scrollIntoViewIfNeeded();
  const box = (await row.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await topIsIn(row, row)).toBe(true);
}

for (const look of LOOKS) {
  for (const theme of THEMES) {
    const globals = { look, theme } as const;
    const label = `${look}, ${theme}`;

    test.describe(`modal layers over the bottom bar (${label})`, () => {
      test("the Layers sheet covers the tab bar and its last row is pressable", async ({ page }) => {
        await open(page, "navigation-modaloverbars--layers-sheet", globals);
        const sheet = page.getByRole("dialog", { name: "Layers" });
        await expect(sheet).toBeVisible();
        const bar = page.locator("nav[aria-label='Main navigation']");
        // The bar keeps its room, so it still has a box, and it is hidden.
        await expect(bar).toBeHidden();
        await expectBarOut(bar, bar.locator("button"));

        // The scrim covers the whole page, the bar's place included.
        const box = (await bar.boundingBox())!;
        const atBar = await page.evaluate(
          ({ x, y }) => {
            const hit = document.elementFromPoint(x, y);
            return hit?.closest("[data-wp-layer]") !== null;
          },
          { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        );
        expect(atBar).toBe(true);

        const last = sheet.getByRole("checkbox").last();
        await expectReachable(page, last);
        const before = await last.isChecked();
        await last.click();
        expect(await last.isChecked()).toBe(!before);

        // Scrolled to the end, the sheet's own bottom padding is below the
        // last row: it does not sit on the screen's edge.
        await last.evaluate((element) => {
          let node = element.parentElement;
          while (node !== null && node.scrollHeight <= node.clientHeight) {
            node = node.parentElement;
          }
          node?.scrollTo(0, node.scrollHeight);
        });
        const lastBox = (await last.boundingBox())!;
        const panel = (await sheet.boundingBox())!;
        expect(panel.y + panel.height).toBeGreaterThanOrEqual(PHONE[1] - 1);
        expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(PHONE[1] - 8);

        if (SHOTS !== undefined) {
          mkdirSync(SHOTS, { recursive: true });
          await page.screenshot({
            path: `${SHOTS}/layers-sheet-${look}-${theme}-390.png`,
          });
        }

        await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        await expect(bar).toBeVisible();
      });

      test("a plain sheet covers the tab bar and its last row is pressable", async ({ page }) => {
        await open(page, "navigation-modaloverbars--sheet", globals);
        const sheet = page.getByRole("dialog");
        await expect(sheet).toBeVisible();
        const bar = page.locator("nav[aria-label='Main navigation']");
        await expect(bar).toBeHidden();
        await expectBarOut(bar, bar.locator("button"));

        const last = page.getByTestId("last-row").getByRole("button");
        await expectReachable(page, last);
        await last.click();
        await expect(sheet).toBeHidden();
        await expect(bar).toBeVisible();
      });

      test("a dialog covers the tab bar", async ({ page }) => {
        await open(page, "navigation-modaloverbars--dialog", globals);
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        const bar = page.locator("nav[aria-label='Main navigation']");
        await expect(bar).toBeHidden();
        await expectBarOut(bar, bar.locator("button"));
        await dialog.getByRole("button").first().click();
        await expect(dialog).toBeHidden();
        await expect(bar).toBeVisible();
      });
    });
  }
}

test.describe("modal layers under the iOS shell's native tab bar", () => {
  const globals = { look: "ios", theme: "light" } as const;

  test("the native bar leaves while the Layers sheet is open and returns after", async ({ page }) => {
    await open(
      page,
      "navigation-modaloverbars--layers-sheet-native-tab-bar",
      globals,
    );
    const sheet = page.getByRole("dialog", { name: "Layers" });
    await expect(sheet).toBeVisible();
    const native = page.locator("[data-native-simulation] .native");
    await expect(native).not.toHaveAttribute("data-visible");
    // It slides away with its own animation: wait for it to be out of reach.
    const tabs = native.getByRole("button");
    await expect(async () => {
      for (let index = 0; index < (await tabs.count()); index++) {
        const box = await tabs.nth(index).boundingBox();
        expect(box === null || box.y >= PHONE[1] - 1).toBe(true);
      }
    }).toPass();

    const last = sheet.getByRole("checkbox").last();
    await expectReachable(page, last);
    await last.click();

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(native).toHaveAttribute("data-visible", "true");
  });
});
