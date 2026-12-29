import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for reacting (03 §6.2): the quick-reaction pill, the full
// picker, its search, its keys and its default editor, on the web look and on
// the phone looks' held-message layer. Every wait is on a state, never on a
// fixed delay.

const DESKTOP = [1100, 860] as const;
const PHONE = [390, 844] as const;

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

/** Presses a button with the keyboard, which works in every engine. */
async function press(button: Locator): Promise<void> {
  await button.focus();
  await button.press("Enter");
}

const message = (
  page: Page,
  which: "other" | "long" | "photo" | "voice" | "own",
) => page.locator(`[data-demo="${which}"]`);
const chip = (scope: Locator, emoji: string) =>
  scope.getByRole("button", { name: new RegExp(`^\\P{L}*${emoji}`, "u") });
const pill = (page: Page) =>
  page.getByRole("toolbar", { name: "Quick reactions" });
const picker = (page: Page) =>
  page.getByRole("dialog", { name: "Choose a reaction" });
const haptics = (page: Page) => page.getByText(/^Haptics:/);

test.describe("web look", () => {
  test("the reaction button opens the pill; a pick adds, picking it again takes it back", async ({ page }) => {
    await open(page, "feed-reactions--interactive");
    const other = message(page, "other");
    const add = other.getByRole("button", { name: "Add reaction" });
    await press(add);
    await expect(pill(page)).toBeVisible();
    // Focus starts on the first emoji; the arrows move along the pill.
    const first = pill(page).getByRole("button", {
      name: /React with .*\u{1F44D}/u,
    });
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(
      pill(page).getByRole("button", { name: /React with .*\u{1F602}/u }),
    ).toBeFocused();
    await page.keyboard.press("End");
    await expect(pill(page).getByRole("button", { name: "More reactions" }))
      .toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await expect(pill(page)).toHaveCount(0);
    await expect(chip(other, "\u{1F44D}")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(add).toBeFocused();

    // The pill marks the viewer's own reaction, and it takes it back.
    await press(add);
    const own = pill(page).getByRole("button", {
      name: /React with .*\u{1F44D}/u,
    });
    await expect(own).toHaveAttribute("aria-pressed", "true");
    await press(own);
    await expect(chip(other, "\u{1F44D}")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("Escape and a press outside close the pill", async ({ page }) => {
    await open(page, "feed-reactions--interactive");
    const add = message(page, "other").getByRole("button", {
      name: "Add reaction",
    });
    await press(add);
    await expect(pill(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(pill(page)).toHaveCount(0);
    await press(add);
    await expect(pill(page)).toBeVisible();
    await page.mouse.click(1000, 800);
    await expect(pill(page)).toHaveCount(0);
  });

  test("a right click opens the actions, which have no React item", async ({ page }) => {
    await open(page, "feed-reactions--interactive");
    await message(page, "own").getByRole("group", { name: /^You, / }).click({
      button: "right",
    });
    const menu = page.getByRole("menu", { name: "Message actions" });
    await expect(menu.getByRole("menuitem")).toHaveText([
      "Reply",
      "Copy",
      "Edit",
      "Delete",
    ]);
    await press(menu.getByRole("menuitem", { name: "Reply" }));
    await expect(page.getByText(/Last action: \W*reply/)).toBeVisible();
  });

  test("the picker: search, keys, Enter picks the first result, and it counts as used", async ({ page }) => {
    await open(page, "feed-reactions--interactive");
    const other = message(page, "other");
    await press(other.getByRole("button", { name: "Add reaction" }));
    await press(pill(page).getByRole("button", { name: "More reactions" }));
    const dialog = picker(page);
    const search = dialog.getByRole("combobox", { name: "Search emoji" });
    await expect(search).toBeFocused();
    // The categories load, and the bar jumps to one.
    await expect(dialog.getByRole("heading", { name: "Animals and nature" }))
      .toBeAttached();
    await press(
      dialog.getByRole("toolbar", { name: "Emoji categories" }).getByRole(
        "button",
        { name: "Flags", exact: true },
      ),
    );
    await expect(dialog.getByRole("button", { name: "Flags", exact: true }))
      .toHaveAttribute("aria-current", "true");
    await expect(dialog.getByRole("heading", { name: "Flags" }))
      .toBeInViewport();

    await search.fill("pizza");
    const result = dialog.getByRole("button", { name: "pizza", exact: true });
    await expect(result).toBeVisible();
    await search.fill("zzzzqq");
    await expect(dialog.getByText("No emoji match that.")).toBeVisible();

    // ArrowDown goes from the search into the grid; the arrows move in it.
    await search.fill("cat");
    await search.press("ArrowDown");
    const cells = dialog.locator("[data-emoji-cell]");
    await expect(cells.first()).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(cells.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    await expect(search).toBeFocused();

    await search.fill("pizza");
    await search.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(chip(other, "\u{1F355}")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // It is now among the most used.
    await press(other.getByRole("button", { name: "Add reaction" }));
    await press(pill(page).getByRole("button", { name: "More reactions" }));
    const frequent = picker(page).getByRole("region", {
      name: "Frequently used",
    });
    await expect(frequent.getByRole("button", { name: "pizza" })).toBeVisible();
  });

  test("Edit puts a new default in the first slot, and the pill has it", async ({ page }) => {
    await open(page, "feed-reactions--interactive");
    const other = message(page, "other");
    await press(other.getByRole("button", { name: "Add reaction" }));
    await press(pill(page).getByRole("button", { name: "More reactions" }));
    const dialog = picker(page);
    await press(dialog.getByRole("button", { name: "Edit", exact: true }));
    const slots = dialog.getByRole("group", { name: "Default reactions" })
      .getByRole("button");
    await expect(slots).toHaveCount(6);
    await expect(slots.first()).toHaveAttribute("aria-pressed", "true");
    await press(slots.nth(2));
    await expect(slots.nth(2)).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("combobox", { name: "Search emoji" }).fill("pizza");
    await press(dialog.getByRole("button", { name: "pizza", exact: true }));
    // Editing does not react.
    await expect(dialog).toBeVisible();
    await expect(chip(other, "\u{1F355}")).toHaveCount(0);
    // The skin tone is a choice of six.
    const tones = dialog.getByRole("radiogroup", { name: "Skin tone" });
    await press(tones.getByRole("radio", { name: "Medium skin tone" }));
    await expect(tones.getByRole("radio", { name: "Medium skin tone" }))
      .toHaveAttribute("aria-checked", "true");
    await dialog.getByRole("combobox", { name: "Search emoji" }).fill("");
    await press(dialog.getByRole("button", { name: "Done", exact: true }));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await press(other.getByRole("button", { name: "Add reaction" }));
    const buttons = pill(page).getByRole("button");
    await expect(buttons.nth(2)).toHaveAccessibleName(
      /React with .*\u{1F355}/u,
    );
    await expect(buttons).toHaveCount(7);
  });
});

/**
 * The picker never scrolls sideways: its scroller is no wider than itself,
 * and nothing around it (the sheet, the popover, the layer) has moved.
 */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const cell = document.querySelector("[data-emoji-cell]");
    if (cell === null) return "no emoji";
    let node: Element | null = cell.parentElement;
    let scroller: Element | undefined;
    const moved: string[] = [];
    while (node !== null) {
      const style = getComputedStyle(node);
      if (
        scroller === undefined &&
        (style.overflowY === "auto" || style.overflowY === "scroll")
      ) {
        scroller = node;
      }
      if (node.scrollLeft !== 0) moved.push(node.className);
      node = node.parentElement;
    }
    if (scroller === undefined) return "no scroller";
    if (scroller.scrollWidth > scroller.clientWidth) {
      return `scroller ${scroller.scrollWidth} > ${scroller.clientWidth}`;
    }
    return moved.length === 0 ? "ok" : `scrolled: ${moved.join(", ")}`;
  });
  expect(result).toBe("ok");
}

/** Moves around the grid with the keys, which scrolls it. */
async function walkGrid(page: Page): Promise<void> {
  const dialog = picker(page);
  await expect(dialog.getByRole("heading", { name: "Flags" })).toBeAttached();
  await dialog.getByRole("combobox", { name: "Search emoji" }).focus();
  await page.keyboard.press("ArrowDown");
  for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(dialog.locator("[data-emoji-cell]").last()).toBeFocused();
}

/**
 * Holds a press on `target` until the layer opens, lets go, and then sends
 * what a phone sends after the finger lifts: a touch end, then a mouse down,
 * up and click where the finger was.
 */
async function holdAndRelease(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(page.getByRole("dialog", { name: /, / })).toBeVisible();
  await page.mouse.up();
  await page.evaluate(([px, py]) => {
    const element = document.elementFromPoint(px!, py!)!;
    element.dispatchEvent(
      new Event("touchend", { bubbles: true, cancelable: true }),
    );
    for (const type of ["mousedown", "mouseup", "click"]) {
      element.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: px!,
          clientY: py!,
          detail: 1,
        }),
      );
    }
  }, [x, y]);
}

test.describe("media messages on a phone", () => {
  test.use({ hasTouch: true });

  for (const look of ["ios", "android"] as const) {
    test(`${look}: a long press on a photo opens the layer; a tap opens the photo`, async ({ page }) => {
      await open(page, "feed-reactions--interactive", { look }, PHONE);
      const photo = message(page, "photo").getByRole("listitem").first();
      await photo.scrollIntoViewIfNeeded();
      await holdAndRelease(page, photo);
      const layer = page.getByRole("dialog", { name: /, / });
      await expect(layer).toBeVisible();
      await expect(layer.getByRole("toolbar", { name: "Quick reactions" }))
        .toBeVisible();
      await expect(page.getByText(/Last action:\W*open/)).toHaveCount(0);
      // The pill reacts to the photo.
      await press(
        layer.getByRole("button", { name: /React with .*\u{1F525}/u }),
      );
      await expect(layer).toHaveCount(0);
      await expect(chip(message(page, "photo"), "\u{1F525}"))
        .toHaveAttribute("aria-pressed", "true");
      // A short tap is still the photo's own.
      await photo.tap();
      await expect(page.getByText(/Last action:\W*open/)).toBeVisible();
    });
  }

  test("a long press on the voice play button opens the layer, a tap plays", async ({ page }) => {
    await open(page, "feed-reactions--interactive", { look: "ios" }, PHONE);
    const play = message(page, "voice").getByRole("button", {
      name: /^Play voice message/,
    });
    await play.scrollIntoViewIfNeeded();
    await holdAndRelease(page, play);
    const layer = page.getByRole("dialog", { name: /, / });
    await expect(layer).toBeVisible();
    await expect(page.getByText(/Last action:\W*play/)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(layer).toHaveCount(0);
    await play.tap();
    await expect(page.getByText(/Last action:\W*play/)).toBeVisible();
  });

  test("a real held touch on a photo (Chromium)", async ({ page, browserName }) => {
    test.skip(
      browserName !== "chromium",
      "a held touch is driven through the DevTools protocol",
    );
    await open(page, "feed-reactions--interactive", { look: "ios" }, PHONE);
    const photo = message(page, "photo").getByRole("listitem").first();
    await photo.scrollIntoViewIfNeeded();
    const box = (await photo.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [point],
    });
    const layer = page.getByRole("dialog", { name: /, / });
    await expect(layer).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(layer.getByRole("toolbar", { name: "Quick reactions" }))
      .toBeVisible();
    await expect(page.getByText(/Last action:\W*open/)).toHaveCount(0);
  });
});

/**
 * Watches the overlay layers every frame from the page's start: anything
 * drawn at a layer's top-left corner, and, when the held message starts to
 * close, where its lifted copy is headed.
 */
async function watchLayers(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const corner: string[] = [];
    const settle: { filled: boolean; risen: boolean; home: string }[] = [];
    Object.assign(globalThis, { __corner: corner, __settle: settle });
    // The moment the layer starts to close, however briefly it lasts: the
    // copy is still there, and it heads back to where the message is.
    new MutationObserver((records) => {
      for (const record of records) {
        const focus = record.target as HTMLElement;
        if (
          !focus.classList.contains("focus") ||
          focus.dataset["state"] !== "closing" || settle.length > 0
        ) continue;
        const lifted = focus.querySelector<HTMLElement>(".lifted");
        if (lifted === null) continue;
        const style = getComputedStyle(lifted);
        settle.push({
          filled: lifted.childElementCount > 0,
          risen: focus.hasAttribute("data-risen"),
          home: `${
            Math.round(Number.parseFloat(style.getPropertyValue("--from-x")))
          }px ${
            Math.round(Number.parseFloat(style.getPropertyValue("--from-y")))
          }px`,
        });
      }
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-state"],
    });
    const tick = () => {
      for (const el of document.querySelectorAll("[data-wp-layer] *")) {
        const layer = el.closest("[data-wp-layer]")!;
        const origin = layer.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) continue;
        const x = box.left - origin.left;
        const y = box.top - origin.top;
        if (x > 8 || y > 8) continue;
        if (el.matches(".backdrop, .focus, .safe, .frame, .layer")) continue;
        let shown = true;
        for (
          let n: Element | null = el;
          n !== null && n !== layer;
          n = n.parentElement
        ) {
          const style = getComputedStyle(n);
          if (
            style.visibility === "hidden" || Number(style.opacity) < 0.05 ||
            style.clipPath !== "none"
          ) shown = false;
        }
        if (shown) corner.push(`${el.tagName}.${el.className} at ${x},${y}`);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test.describe("closing the held message", () => {
  test.use({ hasTouch: true, reducedMotion: "no-preference" });

  for (const how of ["an emoji", "a tap outside"] as const) {
    test(`with ${how}: nothing is drawn at the corner, and the message settles back`, async ({ page }) => {
      await watchLayers(page);
      await open(
        page,
        "feed-reactions--interactive",
        { look: "android" },
        PHONE,
      );
      const bubble = message(page, "other").getByRole("group").first();
      const start = (await bubble.boundingBox())!;
      await page.mouse.move(
        start.x + start.width / 2,
        start.y + start.height / 2,
      );
      await page.mouse.down();
      const layer = page.getByRole("dialog", { name: /, / });
      await expect(layer).toBeVisible();
      await page.mouse.up();
      await expect(pill(page)).toBeVisible();
      // Where the message is in the layer: what the copy goes back to.
      const home = await page.evaluate(([x, y]) => {
        const origin = document.querySelector("[data-wp-layer] .focus")!
          .closest("[data-wp-layer]")!.getBoundingClientRect();
        return `${Math.round(x! - origin.left)}px ${
          Math.round(y! - origin.top)
        }px`;
      }, [start.x, start.y]);
      if (how === "an emoji") {
        await pill(page).getByRole("button", {
          name: /React with .*\u{1F44D}/u,
        })
          .tap();
      } else {
        await expect(async () => {
          await page.mouse.click(20, 820);
          await expect(layer).toHaveCount(0, { timeout: 250 });
        }).toPass();
      }
      await expect(layer).toHaveCount(0);
      const corner = await page.evaluate(() =>
        (globalThis as unknown as { __corner: string[] }).__corner
      );
      expect(corner).toEqual([]);
      // The copy was still there when the close began, heading back to the
      // message.
      const settle = await page.evaluate(() =>
        (globalThis as unknown as {
          __settle: { filled: boolean; risen: boolean; home: string }[];
        }).__settle
      );
      expect(settle).toEqual([{ filled: true, risen: true, home }]);
    });
  }
});

test.describe("the picker never scrolls sideways", () => {
  for (const [width, height] of [[1280, 860], [390, 844]] as const) {
    test(`web at ${width}`, async ({ page }) => {
      await open(page, "feed-reactions--interactive", {}, [width, height]);
      await press(
        message(page, "other").getByRole("button", { name: "Add reaction" }),
      );
      await press(pill(page).getByRole("button", { name: "More reactions" }));
      await expect(picker(page)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await walkGrid(page);
      await expectNoSidewaysScroll(page);
      const [panel, search] = await Promise.all([
        picker(page).boundingBox(),
        picker(page).getByRole("combobox", { name: "Search emoji" })
          .boundingBox(),
      ]);
      expect(search!.x).toBeGreaterThanOrEqual(panel!.x);
    });
  }

  test("the iOS sheet", async ({ page }) => {
    await open(page, "feed-reactions--picker-open", { look: "ios" }, PHONE);
    await expect(picker(page)).toBeVisible();
    await expectNoSidewaysScroll(page);
    await walkGrid(page);
    await expectNoSidewaysScroll(page);
  });
});

test.describe("phone looks", () => {
  for (const look of ["ios", "android"] as const) {
    test(`${look}: holding a message lifts it with the pill and the actions`, async ({ page }) => {
      await open(page, "feed-reactions--interactive", { look }, PHONE);
      const bubble = message(page, "own").getByRole("group", {
        name: /^You, /,
      });
      await bubble.scrollIntoViewIfNeeded();
      const box = (await bubble.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const layer = page.getByRole("dialog", { name: /^You, / });
      await expect(layer).toBeVisible();
      await page.mouse.up();
      await expect(haptics(page)).toContainText("impact:medium");
      await expect(layer.getByRole("toolbar", { name: "Quick reactions" }))
        .toBeVisible();
      const items = layer.getByRole("menu", { name: "Message actions" })
        .getByRole("menuitem");
      await expect(items).toHaveText(["Reply", "Copy", "Edit", "Delete"]);
      // The own reaction is marked; the pill sits above the actions.
      await expect(
        layer.getByRole("button", { name: /React with .*\u{1F525}/u }),
      )
        .toHaveAttribute("aria-pressed", "true");
      const [pillBox, menuBox] = await Promise.all([
        layer.getByRole("toolbar").boundingBox(),
        layer.getByRole("menu").boundingBox(),
      ]);
      expect(pillBox!.y + pillBox!.height).toBeLessThan(menuBox!.y);
      // Taking the reaction back from the pill.
      await press(
        layer.getByRole("button", { name: /React with .*\u{1F525}/u }),
      );
      await expect(layer).toHaveCount(0);
      await expect(chip(message(page, "own"), "\u{1F525}")).toHaveCount(0);
      await expect(haptics(page)).toContainText("selection");
    });
  }

  test("the keyboard way in: More actions opens the layer, the menu's keys, Escape", async ({ page }) => {
    await open(page, "feed-reactions--interactive", { look: "ios" }, PHONE);
    const more = message(page, "own").getByRole("button", {
      name: "More actions",
    });
    await press(more);
    const layer = page.getByRole("dialog", { name: /^You, / });
    await expect(layer.getByRole("button", { name: /React with .*\u{1F44D}/u }))
      .toBeFocused();
    await page.keyboard.press("Escape");
    await expect(layer).toHaveCount(0);
    await expect(more).toBeFocused();

    await press(more);
    const reply = layer.getByRole("menuitem", { name: "Reply" });
    await reply.focus();
    await page.keyboard.press("End");
    await expect(layer.getByRole("menuitem", { name: "Delete" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(reply).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(layer).toHaveCount(0);
    await expect(page.getByText(/Last action: \W*copy/)).toBeVisible();
  });

  test("a tap outside closes it", async ({ page }) => {
    await open(page, "feed-reactions--held", { look: "android" }, PHONE);
    const layer = page.getByRole("dialog", { name: /, / });
    await expect(layer).toBeVisible();
    await page.mouse.click(20, 820);
    await expect(layer).toHaveCount(0);
  });

  for (const look of ["ios", "android"] as const) {
    test(`${look}: after a long press the release and its click do not close the layer`, async ({ page }) => {
      await open(page, "feed-reactions--interactive", { look }, PHONE);
      const other = message(page, "other");
      const bubble = other.getByRole("group").first();
      const box = (await bubble.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const layer = page.getByRole("dialog", { name: /, / });
      await expect(layer).toBeVisible();
      await page.mouse.up();
      // What a phone sends after lifting the finger: the touch end, then a
      // mouse down, up and click (and on Android a context menu) where the
      // finger was, which is now inside the layer (here a reaction).
      const target = await page.evaluate(([px, py]) => {
        const element = document.elementFromPoint(px!, py!)!;
        element.dispatchEvent(
          new Event("touchend", { bubbles: true, cancelable: true }),
        );
        for (const type of ["mousedown", "mouseup", "click", "contextmenu"]) {
          element.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              clientX: px!,
              clientY: py!,
              // A tap's click counts one press, as a mouse click does.
              detail: 1,
            }),
          );
        }
        return element.closest("button")?.getAttribute("aria-label") ??
          element.className;
      }, [x, y]);
      expect(target).not.toBe("");
      await expect(layer).toBeVisible();
      await expect(pill(page)).toBeVisible();
      await expect(chip(other, "\u{1F44D}")).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      // A deliberate tap afterwards still closes it.
      await expect(async () => {
        await page.mouse.click(20, 820);
        await expect(layer).toHaveCount(0, { timeout: 250 });
      }).toPass();
    });
  }

  test("+ opens the picker sheet; a flag from it is added and both close", async ({ page }) => {
    await open(page, "feed-reactions--held", { look: "ios" }, PHONE);
    await press(pill(page).getByRole("button", { name: "More reactions" }));
    const sheet = picker(page);
    await expect(sheet).toBeVisible();
    // The search does not raise the keyboard on a phone.
    await expect(sheet.getByRole("combobox", { name: "Search emoji" })).not
      .toBeFocused();
    await expect(sheet.getByRole("region", { name: "Default reactions" }))
      .toBeVisible();
    await expect(
      sheet.getByRole("region", { name: "Frequently used" }).getByRole(
        "button",
      ),
    )
      .toHaveCount(5);
    // The bar's categories are there once the emoji have loaded.
    const flags = sheet.getByRole("button", { name: "Flags", exact: true });
    await expect(flags).toBeEnabled();
    await press(flags);
    await expect(sheet.getByRole("heading", { name: "Flags" }))
      .toBeInViewport();
    // Far down the flags; focus brings it into view.
    await press(sheet.getByRole("button", { name: "flag: Scotland" }));
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(chip(message(page, "other"), "\u{1F3F4}")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  test("closing the sheet closes the held message too", async ({ page }) => {
    await open(page, "feed-reactions--picker-open", { look: "android" }, PHONE);
    const sheet = picker(page);
    await expect(sheet).toBeVisible();
    await press(sheet.getByRole("button", { name: "Close", exact: true }));
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
