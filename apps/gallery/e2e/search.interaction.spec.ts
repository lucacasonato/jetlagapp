import {
  type Browser,
  expect,
  type Page,
  test,
  type TestInfo,
} from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { newGalleryContext, openStory } from "./stories.ts";

// Interaction tests for the search overlay (04 §5.2): a field-looking button
// opens it, the field has the focus, the results are the one list that
// scrolls, a pick comes back, and Cancel, the back arrow, Escape and the
// Android back button close it. The phone tests run with touch, and as a
// mobile viewport where the browser has one (Firefox does not).

const STORY = "overlays-searchoverlay--trigger";

async function open(
  page: Page,
  globals: Partial<GalleryGlobals> = {},
  viewport: readonly [number, number] = [1280, 900],
): Promise<void> {
  await openStory(
    page,
    { id: STORY, title: STORY, name: STORY },
    { name: STORY, globals: { look: "web", ...globals }, viewport },
  );
}

/** A phone page: 390 by 844, with touch. */
async function phone(
  browser: Browser,
  browserName: string,
  project: TestInfo["project"],
): Promise<Page> {
  const context = await newGalleryContext(browser, project, {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    ...(browserName === "firefox" ? {} : { isMobile: true }),
  });
  return context.newPage();
}

const trigger = (page: Page) =>
  page.getByRole("button", { name: /^Search stations/ });
const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Search stations" });
const field = (page: Page) =>
  dialog(page).getByRole("combobox", { name: "Search stations" });
// The message wraps its value in bidi isolation marks. They are not text.
const picked = (page: Page, text: string) =>
  expect(page.getByTestId("value")).toHaveText(
    new RegExp(`^[⁦-⁩]*${text}[⁦-⁩]*$`),
  );

test.describe("SearchOverlay", () => {
  test("opens with the field focused and the nearest stations", async ({ page }) => {
    await open(page);
    await expect(trigger(page)).toHaveAttribute("aria-haspopup", "dialog");
    await trigger(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await expect(dialog(page).getByRole("group", { name: "Nearest stations" }))
      .toBeVisible();
    await expect(dialog(page).getByRole("option")).toHaveCount(6);
    await expect(dialog(page).getByRole("option").first()).toContainText(
      "Bahnhof Museumstrasse",
    );
  });

  test("typing filters, starts-with first, and says how many", async ({ page }) => {
    await open(page);
    await trigger(page).click();
    await field(page).fill("zürich");
    const options = dialog(page).getByRole("option");
    await expect(options).toHaveCount(20);
    await expect(options.first()).toContainText("Zürich");
    await expect(page.getByRole("status").filter({ hasText: "20 results" }))
      .toBeAttached();
    await expect(dialog(page).getByText("Showing 20 of 29")).toBeAttached();
    await field(page).fill("platz");
    await expect(options).toHaveCount(6);
    await field(page).fill("qqq");
    await expect(options).toHaveCount(0);
    await expect(dialog(page).getByText("No station is called that."))
      .toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "No results" }))
      .toBeAttached();
  });

  test("the arrow keys move through the rows and Enter picks", async ({ page }) => {
    await open(page);
    await trigger(page).click();
    await field(page).fill("platz");
    await field(page).press("ArrowDown");
    await field(page).press("ArrowDown");
    const active = await field(page).getAttribute("aria-activedescendant");
    expect(active).not.toBeNull();
    const row = page.locator(`[id="${active}"]`);
    await expect(row).toHaveAttribute("data-active", "true");
    const name = (await row.getAttribute("data-value")) ?? "";
    await field(page).press("ArrowUp");
    await field(page).press("ArrowDown");
    await field(page).press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await picked(page, name);
    // Focus goes back to what opened it.
    await expect(trigger(page)).toBeFocused();
    await expect(trigger(page)).toHaveAccessibleName(
      new RegExp(`^Search stations \\W*${name}\\W*$`),
    );
  });

  test("Tab stays in the overlay; Escape closes it without a pick", async ({ page }) => {
    await open(page);
    await trigger(page).click();
    await field(page).fill("bern");
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    const inside = await page.evaluate(() =>
      document.activeElement?.closest('[role="dialog"]') !== null
    );
    expect(inside).toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await picked(page, "");
    await expect(trigger(page)).toBeFocused();
  });

  test("a wide window shows a dialog over the page, not the whole screen", async ({ page }) => {
    await open(page);
    await trigger(page).click();
    const box = await dialog(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeLessThan(1280 * 0.6);
    expect(box!.x).toBeGreaterThan(100);
    await expect(dialog(page).getByRole("button", { name: "Close" }))
      .toBeVisible();
    // A press on the scrim closes it.
    await page.mouse.click(40, 600);
    await expect(dialog(page)).toHaveCount(0);
  });

  test(
    "a phone: full screen, the list is the one area that scrolls, a tap picks",
    async ({ browser, browserName }, info) => {
      const page = await phone(browser, browserName, info.project);
      await open(page, { look: "ios" }, [390, 844]);
      await trigger(page).tap();
      await expect(dialog(page)).toBeVisible();
      // It fills the app: the layer's host (the gallery's frame is the screen).
      const box = await dialog(page).boundingBox();
      const host = await dialog(page).evaluate((el) => {
        const r = el.closest("[data-wp-layer]")!.parentElement!
          .getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      });
      expect(box).toEqual(host);
      expect(host.width).toBe(390);
      await field(page).fill("zürich");
      await expect(dialog(page).getByRole("option")).toHaveCount(20);
      const scroll = await page.evaluate(() => {
        const root = document.scrollingElement!;
        const areas = Array.from(document.querySelectorAll<HTMLElement>("*"))
          .filter((el) => {
            const y = getComputedStyle(el).overflowY;
            return (y === "auto" || y === "scroll") &&
              el.scrollHeight > el.clientHeight + 1 &&
              el.closest('[role="dialog"]') !== null;
          });
        return {
          page: root.scrollHeight > root.clientHeight + 1,
          areas: areas.map((el) => el.className),
        };
      });
      expect(scroll.page).toBe(false);
      expect(scroll.areas).toHaveLength(1);
      const last = dialog(page).getByRole("option").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
      const name = (await last.getAttribute("data-value")) ?? "";
      await last.tap();
      await expect(dialog(page)).toHaveCount(0);
      await picked(page, name);
      await page.context().close();
    },
  );

  test(
    "iOS: Cancel at the trailing edge closes it",
    async ({ browser, browserName }, info) => {
      const page = await phone(browser, browserName, info.project);
      await open(page, { look: "ios" }, [390, 844]);
      await trigger(page).tap();
      const cancel = dialog(page).getByRole("button", { name: "Cancel" });
      const field_ = await field(page).boundingBox();
      const button = await cancel.boundingBox();
      expect(button!.x).toBeGreaterThan(field_!.x);
      await expect(dialog(page).getByRole("button", { name: "Back" }))
        .toHaveCount(0);
      await cancel.tap();
      await expect(dialog(page)).toHaveCount(0);
      await page.context().close();
    },
  );

  test(
    "Android: the back arrow and the back button close it",
    async ({ browser, browserName }, info) => {
      const page = await phone(browser, browserName, info.project);
      await open(page, { look: "android" }, [390, 844]);
      await trigger(page).tap();
      const back = dialog(page).getByRole("button", { name: "Back" });
      const field_ = await field(page).boundingBox();
      expect((await back.boundingBox())!.x).toBeLessThan(field_!.x);
      await expect(dialog(page).getByRole("button", { name: "Cancel" }))
        .toHaveCount(0);
      await back.tap();
      await expect(dialog(page)).toHaveCount(0);
      // The system back (the browser's back key stands in for it) closes the
      // overlay first.
      await trigger(page).tap();
      await expect(dialog(page)).toBeVisible();
      await page.evaluate(() =>
        globalThis.dispatchEvent(
          new KeyboardEvent("keydown", { key: "BrowserBack" }),
        )
      );
      await expect(dialog(page)).toHaveCount(0);
      await picked(page, "");
      await page.context().close();
    },
  );

  test(
    "the list ends above the keyboard the shell reports",
    async ({ browser, browserName }, info) => {
      const page = await phone(browser, browserName, info.project);
      await open(page, { look: "ios" }, [390, 844]);
      await page.evaluate(() =>
        document.documentElement.style.setProperty(
          "--wp-keyboard-inset",
          "300px",
        )
      );
      await trigger(page).tap();
      await field(page).fill("zürich");
      const last = dialog(page).getByRole("option").last();
      await last.scrollIntoViewIfNeeded();
      await page.evaluate(() => {
        const body = document.querySelector('[role="dialog"] .body');
        body?.scrollTo({ top: body.scrollHeight });
      });
      const box = await last.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(844 - 300 + 1);
      await page.context().close();
    },
  );
});
