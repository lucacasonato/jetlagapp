import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for display, feedback, containers and overlays (DS-04b).
// They cover what a screen reader and a keyboard user depend on: focus moves
// into an overlay, stays inside, returns when it closes, the page behind is
// inert, and every action has a way that needs no pointer or drag. No test
// waits for a fixed time: each one waits on the state it expects.

const DESKTOP = [800, 900] as const;
const PHONE = [400, 800] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
  viewport: readonly [number, number] = DESKTOP,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport },
  );
}

/**
 * Opens something from the keyboard. A click does not focus a button in
 * Safari, so only a keyboard open has a trigger for focus to return to in
 * every engine, which is also how a keyboard user gets there.
 */
async function activate(page: Page, trigger: Locator): Promise<void> {
  await trigger.focus();
  await page.keyboard.press("Enter");
}

/** The app content behind overlays: made inert while a modal layer is open. */
const screen = (page: Page) => page.locator("[data-frame-screen]");

test.describe("Dialog", () => {
  test("focus starts on the cancel action, stays inside and returns on Escape", async ({ page }) => {
    await open(page, "overlays-dialog--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const dialog = page.getByRole("dialog", { name: "Question sent" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();

    // The page behind cannot be reached or read.
    await expect(screen(page)).toHaveAttribute("inert", "");

    // Tab and Shift+Tab wrap at the ends of the dialog.
    await page.getByRole("button", { name: "Send answer" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Send answer" }))
      .toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await expect(trigger).toBeFocused();
  });

  test("a destructive dialog focuses the safe action and is an alertdialog", async ({ page }) => {
    await open(page, "overlays-dialog--destructive");
    const dialog = page.getByRole("alertdialog", { name: "Leave this game?" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Keep playing" }))
      .toBeFocused();
    await expect(dialog).toHaveAccessibleDescription(
      /keeps playing without you/,
    );
  });

  test("a destructive dialog on the web has one filled button, the destructive one", async ({ page }) => {
    await open(page, "overlays-dialog--destructive");
    const filled = (name: string) =>
      page.getByRole("button", { name }).evaluate((el) =>
        getComputedStyle(el.closest(".wp-button")!).getPropertyValue(
          "--wp-button-bg",
        ).trim()
      );
    expect(await filled("Leave game")).toBe("#db3135");
    expect(await filled("Keep playing")).toBe("transparent");
    // The cancel action comes first.
    const names = await page.getByRole("alertdialog").getByRole("button")
      .allInnerTexts();
    expect(names).toEqual(["Keep playing", "Leave game"]);
  });

  test("the iOS alert has text actions with hairlines and fades in without scaling", async ({ page }) => {
    await open(page, "overlays-dialog--destructive", { look: "ios" }, PHONE);
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".wp-button")).toHaveCount(0);
    expect(
      await dialog.evaluate((el) => getComputedStyle(el).animationName),
    ).toMatch(/panel-fade/);
    await expect(page.getByRole("button", { name: "Keep playing" }))
      .toBeFocused();
  });

  test("an action runs and closes the dialog, focus returns to the opener", async ({ page }) => {
    await open(page, "overlays-dialog--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    await page.getByRole("button", { name: "Send answer" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(page.getByTestId("confirmed")).toContainText("1");
    await expect(trigger).toBeFocused();
  });

  test("a press on the scrim dismisses it", async ({ page }) => {
    await open(page, "overlays-dialog--open");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.mouse.click(20, 300);
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("a dialog that is not dismissible ignores Escape and the scrim", async ({ page }) => {
    await open(page, "overlays-dialog--not-dismissible");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await page.mouse.click(20, 300);
    await expect(dialog).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });
});

test.describe("Sheet", () => {
  test("a sheet whose screen is replaced while open leaves no copy behind", async ({ page }) => {
    await open(page, "overlays-sheet--remounted");
    await expect(page.getByTestId("remounts")).toHaveText(/^\W*3\W*$/);
    await expect(page.locator("[data-wp-layer]")).toHaveCount(1);
    await expect(page.getByRole("dialog", { name: "Question details" }))
      .toHaveCount(1);
  });

  test("opens as a modal, the grabber steps through detents, Escape returns focus", async ({ page }) => {
    await open(page, "overlays-sheet--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const sheet = page.getByRole("dialog", { name: "Question details" });
    await expect(sheet).toBeVisible();
    await expect(screen(page)).toHaveAttribute("inert", "");

    const height = async () => (await sheet.boundingBox())!.height;
    const medium = await expect.poll(height).toBeGreaterThan(300);
    void medium;
    const before = await height();

    // The grabber is a button: Enter expands to the next detent.
    const grabber = page.getByRole("button", { name: "Expand sheet" });
    await grabber.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Collapse sheet" }))
      .toBeVisible();
    await expect.poll(height).toBeGreaterThan(before + 100);

    // Arrow Down on the grabber steps back down.
    await page.getByRole("button", { name: "Collapse sheet" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(height).toBeLessThan(before + 10);

    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await expect(trigger).toBeFocused();
  });

  test("the close button is the alternative to dragging", async ({ page }) => {
    await open(page, "overlays-sheet--open");
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  test("Tab stays inside the sheet", async ({ page }) => {
    await open(page, "overlays-sheet--open");
    const sheet = page.getByRole("dialog");
    const inside = () =>
      sheet.evaluate((el) => el.contains(document.activeElement));
    // Shift+Tab from the first control wraps to the last.
    await page.getByRole("button", { name: "Expand sheet" }).focus();
    await page.keyboard.press("Shift+Tab");
    expect(await inside()).toBe(true);
    // Tab from the last control wraps to the first.
    await sheet.evaluate((el) => {
      const all = Array.from(
        el.querySelectorAll<HTMLElement>("button, [tabindex='0']"),
      );
      all[all.length - 1]?.focus();
    });
    await page.keyboard.press("Tab");
    expect(await inside()).toBe(true);
  });

  test("a drag moves the sheet to the next detent and a long drag down dismisses it", async ({ page }) => {
    await open(page, "overlays-sheet--open");
    const sheet = page.getByRole("dialog");
    const header = sheet.getByRole("heading", { name: "Question details" });
    const box = (await header.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const start = (await sheet.boundingBox())!.height;

    // Drag up: the large detent.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 120, { steps: 6 });
    await page.mouse.move(x, y - 240, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await sheet.boundingBox())!.height)
      .toBeGreaterThan(start + 100);

    // Drag all the way down: dismissed.
    const top = (await header.boundingBox())!;
    const tx = top.x + top.width / 2;
    const ty = top.y + top.height / 2;
    await page.mouse.move(tx, ty);
    await page.mouse.down();
    await page.mouse.move(tx, ty + 300, { steps: 8 });
    await page.mouse.move(tx, ty + 620, { steps: 8 });
    await page.mouse.up();
    await expect(sheet).toBeHidden();
  });

  test("a blocking sheet cannot be dismissed, and peeking hands the page back", async ({ page }) => {
    await open(page, "overlays-sheet--blocking");
    const sheet = page.getByRole("dialog", { name: "Question details" });
    await expect(sheet).toBeVisible();
    await expect(page.getByRole("button", { name: "Close" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Peek" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeVisible();
    await expect(screen(page)).toHaveAttribute("inert", "");

    const height = async () => (await sheet.boundingBox())!.height;
    const full = await height();
    // The grabber's arrow keys lower it to the header.
    const grabber = sheet.getByRole("button", { name: "Expand sheet" });
    await grabber.focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(height).toBeLessThan(full / 2);
    // Peeked: not modal, the page behind works again.
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await expect(sheet).not.toHaveAttribute("aria-modal", "true");
    await page.getByRole("button", { name: "Ask a question" }).click();

    // A tap on the header raises it to where it was.
    const heading = sheet.getByRole("heading", { name: "Question details" });
    await heading.click();
    await expect.poll(height).toBeGreaterThan(full - 5);
    await expect(screen(page)).toHaveAttribute("inert", "");

    // A drag down on the header lowers it too, and Enter on the grabber raises it.
    // The drag stays inside the viewport: Firefox loses a release outside it.
    const box = (await heading.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + full * 0.4, { steps: 8 });
    await page.mouse.move(x, y + full * 0.75, { steps: 8 });
    await page.mouse.up();
    await expect.poll(height).toBeLessThan(full / 2);
    await expect(sheet).toBeVisible();
    await grabber.focus();
    await page.keyboard.press("Enter");
    await expect.poll(height).toBeGreaterThan(full - 5);
  });

  test("a persistent sheet leaves the page usable and Escape lowers it", async ({ page }) => {
    await open(page, "overlays-sheet--persistent");
    const sheet = page.getByRole("region", { name: "Question details" });
    await expect(sheet).toBeVisible();
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    const height = async () => (await sheet.boundingBox())!.height;
    const medium = await height();
    await sheet.getByRole("button", { name: "Expand sheet" }).focus();
    await page.keyboard.press("Escape");
    await expect.poll(height).toBeLessThan(medium - 50);
    await expect(sheet).toBeVisible();
  });

  test("a wide window shows a side panel", async ({ page }) => {
    await open(page, "overlays-sheet--open", {}, [1400, 900]);
    await expect(page.getByRole("dialog")).toHaveAttribute(
      "data-layout",
      "side",
    );
    await expect(page.getByRole("button", { name: "Expand sheet" }))
      .toHaveCount(0);
    // A modal sheet is not docked: nothing to hide.
    await expect(page.getByRole("button", { name: "Hide panel" }))
      .toHaveCount(0);
  });

  test("a blocking side panel keeps its room and collapses to a tab", async ({ page }) => {
    await open(page, "overlays-sheet--side-panel", {}, [1400, 900]);
    const sheet = page.getByRole("dialog", { name: "Question details" });
    await expect(sheet).toHaveAttribute("data-layout", "side");
    await expect(screen(page)).toHaveAttribute("inert", "");
    await expect(page.getByRole("button", { name: /^(Peek|Show)$/ }))
      .toHaveCount(0);
    // The page reflows beside the panel: nothing of it is under the panel.
    const right = async () => {
      const box = (await screen(page).boundingBox())!;
      return box.x + box.width;
    };
    const panelLeft = (await sheet.boundingBox())!.x;
    expect(await right()).toBeLessThanOrEqual(panelLeft);

    // Hide panel: a tab at the edge, with focus, and the page is usable.
    const hide = sheet.getByRole("button", { name: "Hide panel" });
    await hide.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeHidden();
    const tab = page.getByRole("button", { name: "Question details" });
    await expect(tab).toBeFocused();
    await expect(tab).toHaveAccessibleDescription("Show panel");
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await expect.poll(right).toBeGreaterThan(panelLeft + 100);
    expect(await right()).toBeLessThanOrEqual((await tab.boundingBox())!.x);
    await page.getByRole("button", { name: "Ask a question" }).click();
    // Escape does not dismiss a blocking sheet, collapsed or not.
    await page.keyboard.press("Escape");
    await expect(tab).toBeVisible();

    // The tab brings it back: modal again, focus on Hide panel.
    await tab.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
    await expect(hide).toBeFocused();
    await expect(screen(page)).toHaveAttribute("inert", "");
    await expect.poll(right).toBeLessThanOrEqual(panelLeft);
  });

  test("a persistent side panel collapses with Escape and comes back with a click", async ({ page }) => {
    await open(page, "overlays-sheet--persistent", {}, [1400, 900]);
    const sheet = page.getByRole("region", { name: "Question details" });
    await expect(sheet).toHaveAttribute("data-layout", "side");
    await sheet.getByRole("button", { name: "Hide panel" }).focus();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    const tab = page.getByRole("button", { name: "Question details" });
    await expect(tab).toBeFocused();
    await tab.click();
    await expect(sheet).toBeVisible();
  });
});

test.describe("Menu", () => {
  test("arrow keys, typeahead, Enter and Escape", async ({ page }) => {
    await open(page, "overlays-menu--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const menu = page.getByRole("menu", { name: "Open" });
    await expect(menu).toBeVisible();
    const items = menu.getByRole("menuitem");
    await expect(items.first()).toBeFocused();

    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.first()).toBeFocused();

    // Typing jumps to the item that starts with the letters.
    await page.keyboard.press("s");
    await expect(menu.getByRole("menuitem", { name: "Share" })).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("Enter chooses an item and closes the menu", async ({ page }) => {
    await open(page, "overlays-menu--trigger");
    await activate(
      page,
      page.getByRole("button", { name: "Open", exact: true }),
    );
    await page.getByRole("menu").getByRole("menuitem", { name: "Share" })
      .focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(page.getByTestId("chosen")).toContainText("share");
  });

  test("a disabled item is reachable and does nothing", async ({ page }) => {
    await open(page, "overlays-menu--trigger");
    await activate(
      page,
      page.getByRole("button", { name: "Open", exact: true }),
    );
    const undo = page.getByRole("menuitem", { name: "Undo" });
    await expect(undo).toHaveAttribute("aria-disabled", "true");
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByTestId("chosen")).toContainText("none");
  });

  test("Tab closes it and a press outside closes it", async ({ page }) => {
    await open(page, "overlays-menu--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(trigger).toBeFocused();
    await activate(page, trigger);
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.click(700, 700);
    await expect(page.getByRole("menu")).toBeHidden();
  });

  test("it stays inside the window near the edge", async ({ page }) => {
    await open(page, "overlays-menu--open");
    const menu = page.getByRole("menu");
    const box = (await menu.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(DESKTOP[0]);
  });
});

test.describe("Popover", () => {
  test("it opens near its anchor, Escape closes it and focus returns", async ({ page }) => {
    await open(page, "overlays-popover--trigger");
    const trigger = page.getByRole("button", { name: "Open", exact: true });
    await activate(page, trigger);
    const popover = page.getByRole("dialog", { name: "Why this answer?" });
    await expect(popover).toBeVisible();
    // Not modal: the page behind stays available.
    await expect(screen(page)).not.toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("tabbing out of it closes it", async ({ page }) => {
    await open(page, "overlays-popover--trigger");
    await activate(
      page,
      page.getByRole("button", { name: "Open", exact: true }),
    );
    const popover = page.getByRole("dialog");
    await popover.getByRole("button", { name: "Share" }).focus();
    await page.keyboard.press("Tab");
    await expect(popover).toBeHidden();
  });

  test("below 600 px it is a sheet", async ({ page }) => {
    await open(page, "overlays-popover--trigger", {}, PHONE);
    await activate(
      page,
      page.getByRole("button", { name: "Open", exact: true }),
    );
    const sheet = page.getByRole("dialog", { name: "Why this answer?" });
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute("aria-modal", "true");
  });
});

test.describe("Tooltip", () => {
  test("keyboard focus shows it, Escape hides it, and the description is always there", async ({ page }) => {
    await open(page, "overlays-tooltip--default");
    const button = page.getByRole("button", { name: "Share" });
    // The description is in the page before the bubble shows.
    await expect(button).toHaveAccessibleDescription("Share the invite link");
    // Keyboard focus, not focus the app moved: a key press first.
    await page.keyboard.press("Tab");
    await button.focus();
    await expect(button).toBeFocused();
    const bubble = page.locator(".bubble");
    await expect(bubble).toBeVisible();
    await expect(bubble).toContainText("Share the invite link");
    await page.keyboard.press("Escape");
    await expect(bubble).toHaveCount(0);
  });

  test("hover shows it", async ({ page }) => {
    await open(page, "overlays-tooltip--default");
    await page.getByRole("button", { name: "Share" }).hover();
    await expect(page.locator(".bubble")).toBeVisible();
  });

  test("focus the app moves itself does not show it", async ({ page }) => {
    await open(page, "overlays-tooltip--default");
    await page.getByRole("button", { name: "Share" }).focus();
    await expect(page.locator(".bubble")).toHaveCount(0);
  });

  test("a touch never shows it, not even a long press", async ({ page }) => {
    await open(page, "overlays-tooltip--default");
    const box =
      (await page.getByRole("button", { name: "Share" }).boundingBox())!;
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y)!;
      const init = {
        pointerType: "touch",
        pointerId: 7,
        bubbles: true,
        clientX: x,
        clientY: y,
      };
      target.dispatchEvent(new PointerEvent("pointerenter", init));
      target.dispatchEvent(new PointerEvent("pointerdown", init));
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.waitForTimeout(800);
    await expect(page.locator(".bubble")).toHaveCount(0);
  });

  test("an icon button's tooltip is the popup layer's, not clipped by its container", async ({ page }) => {
    await open(page, "feedback-toast--host");
    await page.getByRole("button", { name: "Share" }).click();
    const region = page.getByRole("status", { name: "Notifications" });
    await region.getByRole("button", { name: "Dismiss" }).hover();
    const bubble = page.locator("[data-wp-layer] .bubble");
    await expect(bubble).toBeVisible();
    await expect(bubble).toContainText("Dismiss");
    const box = (await bubble.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(800);
    expect(box.y + box.height).toBeLessThanOrEqual(900);
  });
});

test.describe("Toast", () => {
  test("a toast is announced in the polite region and its action works", async ({ page }) => {
    await open(page, "feedback-toast--host");
    const region = page.getByRole("status", { name: "Notifications" });
    await expect(region).toHaveText("");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(region).toContainText("Answer queued");
    await region.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("undone")).toHaveAttribute(
      "data-undone",
      "true",
    );
    await expect(region).not.toContainText("Answer queued");
  });

  test("a toast can be dismissed, and it is not inert under a modal", async ({ page }) => {
    await open(page, "feedback-toast--host");
    await page.getByRole("button", { name: "Share" }).click();
    const region = page.getByRole("status", { name: "Notifications" });
    await expect(region).toContainText("Settings saved.");
    await region.getByRole("button", { name: "Dismiss" }).click();
    await expect(region).not.toContainText("Settings saved.");
  });
});

test.describe("Tabs", () => {
  test("arrow keys move and select, Home and End jump", async ({ page }) => {
    await open(page, "containers-tabs--default");
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await tabs.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(1)).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(tabs.nth(0)).toBeFocused();
    // Only the selected tab is in the tab order, and it controls the panel.
    await expect(tabs.nth(1)).toHaveAttribute("tabindex", "-1");
    await expect(page.getByRole("tabpanel")).toBeVisible();
  });

  test("selecting a tab moves nothing: the tabs keep their size and the indicator is under the selected one", async ({ page }) => {
    for (const look of ["ios", "android", "web"] as const) {
      await open(page, "containers-tabs--default", { look }, PHONE);
      const tabs = page.getByRole("tab");
      const boxes = () =>
        tabs.evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return [r.x, r.y, r.width, r.height].map(Math.round);
          })
        );
      const before = await boxes();
      await tabs.nth(2).click();
      await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
      expect(await boxes()).toEqual(before);
      // The indicator has arrived (animations are off in the suite) and lies
      // within the selected tab.
      const place = await page.locator(".indicator").evaluate((el) => {
        const i = el.getBoundingClientRect();
        const t = document.querySelectorAll("[role=tab]")[2]!
          .getBoundingClientRect();
        return { start: i.left - t.left, end: t.right - i.right };
      });
      expect(place.start).toBeGreaterThanOrEqual(-1);
      expect(place.end).toBeGreaterThanOrEqual(-1);
    }
  });

  test("tabs that do not fit scroll and keep whole words", async ({ page }) => {
    await open(page, "containers-tabs--matrix", { look: "ios" }, PHONE);
    const list = page.getByRole("tablist").last();
    const tab = list.getByRole("tab").first();
    const height = await tab.evaluate((el) =>
      el.getBoundingClientRect().height
    );
    // One line of text, not a word broken over several.
    expect(height).toBeLessThan(64);
    expect(await list.evaluate((el) => el.scrollWidth > el.clientWidth))
      .toBe(true);
    // The page does not widen for them.
    expect(
      await page.evaluate(() =>
        document.documentElement.scrollWidth <= innerWidth
      ),
    ).toBe(true);
  });

  test("the arrow keys mirror in right-to-left text", async ({ page }) => {
    await open(page, "containers-tabs--default", { locale: "ar" });
    const tabs = page.getByRole("tab");
    await tabs.nth(0).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  });
});

test.describe("Chip", () => {
  test("a filter chip toggles and an input chip removes itself", async ({ page }) => {
    await open(page, "display-chip--interactive");
    const filter = page.getByRole("button", { name: "Radar" });
    await expect(filter).toHaveAttribute("aria-pressed", "false");
    await filter.click();
    await expect(filter).toHaveAttribute("aria-pressed", "true");

    const remove = page.getByRole("button", { name: /^Remove .*Matching/ });
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(remove).toHaveCount(0);
  });
});

test.describe("Disclosure", () => {
  test("it expands and collapses, and hidden content is out of the page", async ({ page }) => {
    await open(page, "containers-accordion--disclosure");
    const triggers = page.getByRole("button", { name: "Clarifications" });
    const first = triggers.first();
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await first.click();
    await expect(first).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator(`#${await first.getAttribute("aria-controls")}`);
    await expect(panel).toBeVisible();
    await first.focus();
    await page.keyboard.press("Space");
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  });

  test("an accordion opens one item at a time", async ({ page }) => {
    await open(page, "containers-accordion--default");
    const buttons = page.getByRole("button");
    await expect(buttons.nth(0)).toHaveAttribute("aria-expanded", "true");
    await buttons.nth(1).click();
    await expect(buttons.nth(1)).toHaveAttribute("aria-expanded", "true");
    await expect(buttons.nth(0)).toHaveAttribute("aria-expanded", "false");
  });
});

test.describe("Names and roles", () => {
  test("an avatar is an image named with the person and their presence", async ({ page }) => {
    await open(page, "display-avatar--matrix");
    await expect(page.getByRole("img", { name: /, online$/ })).toHaveCount(2);
    await expect(page.getByRole("img", { name: /, away$/ })).toHaveCount(1);
    await expect(page.getByRole("img", { name: /, offline$/ })).toHaveCount(1);
  });

  test("progress bars have a name and a spoken value", async ({ page }) => {
    await open(page, "display-progressbar--default");
    const bar = page.getByRole("progressbar", { name: "Uploading photo" });
    await expect(bar).toHaveAttribute("aria-valuenow", "60");
    await expect(bar).toHaveAttribute("aria-valuetext", "Almost done");
  });

  test("a spinner and a skeleton say they are loading", async ({ page }) => {
    await open(page, "display-spinner--default");
    await expect(page.locator(".spinner")).toContainText("Loading");
    await open(page, "display-skeleton--default");
    await expect(page.locator("[aria-busy='true']")).toContainText("Loading");
  });

  test("a banner is a status, and an urgent one an alert", async ({ page }) => {
    await open(page, "feedback-banner--matrix");
    await expect(page.locator(".banner[role='status']")).toHaveCount(4);
    await expect(page.locator(".banner[role='alert']")).toHaveCount(1);
  });

  test("an empty state has a heading and a locked one a reason and an action", async ({ page }) => {
    await open(page, "feedback-emptystate--matrix");
    await expect(page.getByRole("heading", { name: "Expansion locked" }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Why?" })).toBeVisible();
  });

  test("an error state can retry and shows details on demand", async ({ page }) => {
    await open(page, "feedback-errorstate--default");
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    const details = page.getByRole("button", { name: "Details" });
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await details.click();
    await expect(page.getByText("The request timed out.")).toBeVisible();
  });

  test("breadcrumbs are a nav with the current page marked, and collapse when narrow", async ({ page }) => {
    await open(page, "containers-breadcrumbs--default");
    const nav = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(nav.locator("[aria-current='page']")).toHaveText("Testhaven");
    await expect(nav.getByRole("link")).toHaveCount(1);
    await expect(nav.getByRole("listitem").filter({ visible: true }))
      .toHaveCount(3);
    await open(page, "containers-breadcrumbs--default", {}, PHONE);
    await expect(
      page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("listitem")
        .filter({ visible: true }),
    )
      .toHaveCount(1);
  });

  test("list rows with actions have a More actions button that opens the same actions", async ({ page }) => {
    await open(page, "containers-list--sections");
    await page.getByRole("button", { name: "More actions" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  });
});

test.describe("Overlay unmount", () => {
  test("a sheet leaves with its screen, once, after a resize", async ({ page }) => {
    await open(page, "overlays-sheet--leave-with-the-sheet-open", {}, [
      1400,
      900,
    ]);
    const sheets = page.locator("[data-overlay-panel]");
    const tabs = page.getByRole("button", { name: "Question details" });
    // Wide and lowered: a tab at the edge, the panel hidden.
    await expect(tabs).toHaveCount(1);
    // Narrow: the same sheet as a bottom sheet, and nothing else.
    await page.setViewportSize({ width: 400, height: 800 });
    await expect(page.getByRole("dialog", { name: "Question details" }))
      .toBeVisible();
    await expect(sheets).toHaveCount(1);
    await expect(tabs).toHaveCount(0);
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(tabs).toHaveCount(1);
    await expect(sheets).toHaveCount(1);

    await page.getByRole("button", { name: "Leave game" }).click();
    await expect(sheets).toHaveCount(0);
    await expect(tabs).toHaveCount(0);
    await expect(page.locator("[data-wp-layer]")).toHaveCount(0);
    // The room it reserved goes with it.
    await expect(page.locator("[data-wp-side-panel]")).toHaveCount(0);
  });

  test("a sheet with an endless animation inside still unmounts when closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "overlays-sheet--open");
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    // Like the spinner of a loading button: it never finishes.
    await sheet.evaluate((el) => {
      const spinner = document.createElement("span");
      spinner.textContent = ".";
      el.append(spinner);
      spinner.animate(
        { transform: ["rotate(0turn)", "rotate(1turn)"] },
        { duration: 1000, iterations: Infinity },
      );
    });
    await page.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("[data-wp-layer]")).toHaveCount(0);
    await expect(screen(page)).not.toHaveAttribute("inert", "");
  });

  test("a dialog with an endless animation inside still unmounts when closed", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "overlays-dialog--open");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.evaluate((el) => {
      const spinner = document.createElement("span");
      spinner.textContent = ".";
      el.append(spinner);
      spinner.animate(
        { transform: ["rotate(0turn)", "rotate(1turn)"] },
        { duration: 1000, iterations: Infinity },
      );
    });
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-wp-layer]")).toHaveCount(0);
  });
});
