import {
  expect,
  type Locator,
  type Page,
  test as base,
} from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// The code input on a phone (Android Chrome and WebView, Gboard, iOS): one
// real input, and cells that draw its caret and its selection. A phone is a
// touch context with a mobile viewport; Firefox cannot emulate one, and takes
// the touch without the mobile flag. Waits are on page state, never on a timer.

const test = base.extend({
  hasTouch: true,
  isMobile: async ({ browserName }, use) => {
    await use(browserName !== "firefox");
  },
});

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    {
      name: id,
      globals: { look: "android", ...globals },
      viewport: [390, 844],
    },
  );
}

const input = (page: Page) => page.locator("input.real").first();
const cell = (page: Page, index: number) => page.locator(".cell").nth(index);

/** The characters the cells show. */
async function shown(page: Page): Promise<string> {
  return (await page.locator(".cell").allTextContents()).join("").replace(
    /[^0-9A-Za-z]/gu,
    "",
  );
}

/** The cells that show a selection, by position. */
async function selectedCells(page: Page): Promise<number[]> {
  return await page.locator(".cell").evaluateAll((cells) =>
    cells.flatMap((c, i) => c.hasAttribute("data-selected") ? [i] : [])
  );
}

async function selection(field: Locator): Promise<[number, number]> {
  return await field.evaluate((
    el: HTMLInputElement,
  ) => [el.selectionStart ?? -1, el.selectionEnd ?? -1]);
}

async function tapCell(page: Page, index: number): Promise<void> {
  const box = await cell(page, index).boundingBox();
  if (box === null) throw new Error("no cell");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

// Home scrolls the page on macOS: the caret goes to the start with the arrow.
async function toStart(page: Page): Promise<void> {
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
}

const SELECT_ALL = process.platform === "darwin" ? "Meta+a" : "Control+a";

test.describe("CodeInput on a phone", () => {
  test("one labelled input with the right keyboard hints", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    const field = page.getByLabel("Verification code");
    await expect(page.locator("input.real")).toHaveCount(1);
    await expect(field).toHaveAttribute("inputmode", "numeric");
    await expect(field).toHaveAttribute("autocomplete", "one-time-code");
    await expect(field).toHaveAttribute("autocorrect", "off");
    await expect(field).toHaveAttribute("spellcheck", "false");
    await expect(field).toHaveAttribute("enterkeyhint", "done");
    // The cells are decoration: the field is the one thing assistive technology meets.
    await expect(page.locator(".cell[aria-hidden=true]")).toHaveCount(6);

    await open(page, "primitives-codeinput--room-code");
    const room = page.getByLabel("Room code");
    await expect(room).toHaveAttribute("inputmode", "text");
    await expect(room).toHaveAttribute("autocapitalize", "characters");
    // A room code is not a one-time code: no message sheet for it.
    await expect(room).toHaveAttribute("autocomplete", "off");
  });

  test("typing fills the cells and the caret follows", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await expect(input(page)).toBeFocused();
    await input(page).pressSequentially("123");
    expect(await shown(page)).toBe("123");
    expect(await selection(input(page))).toEqual([3, 3]);
    await expect(page.locator(".cell[data-active]")).toHaveCount(1);
    await expect(cell(page, 3)).toHaveAttribute("data-active");
    await expect(page.locator(".cell[data-active] .caret")).toHaveCount(1);
  });

  test("a tap on a filled cell selects it, and typing replaces it", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("123456");
    await tapCell(page, 2);
    expect(await selection(input(page))).toEqual([2, 3]);
    await expect.poll(() => selectedCells(page)).toEqual([2]);
    await page.keyboard.insertText("9");
    expect(await shown(page)).toBe("129456");
    expect(await selection(input(page))).toEqual([3, 3]);
    await expect.poll(() => selectedCells(page)).toEqual([]);
    // A full code keeps its length and the caret moves on.
    await page.keyboard.insertText("8");
    expect(await shown(page)).toBe("129856");
    expect(await selection(input(page))).toEqual([4, 4]);
  });

  test("a tap on an empty cell puts the caret after the last character", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("12");
    await tapCell(page, 5);
    expect(await selection(input(page))).toEqual([2, 2]);
    await expect(cell(page, 2)).toHaveAttribute("data-active");
  });

  test("select all shows on every cell, and typing replaces the code", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("1234");
    await page.keyboard.press(SELECT_ALL);
    await expect.poll(() => selectedCells(page)).toEqual([0, 1, 2, 3]);
    await page.keyboard.insertText("7");
    expect(await shown(page)).toBe("7");
    expect(await selection(input(page))).toEqual([1, 1]);
    await expect.poll(() => selectedCells(page)).toEqual([]);
  });

  test("backspace over a selection deletes all of it", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("123456");
    await toStart(page);
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => selectedCells(page)).toEqual([0, 1]);
    await page.keyboard.press("Backspace");
    expect(await shown(page)).toBe("3456");
    expect(await selection(input(page))).toEqual([0, 0]);
    await expect.poll(() => selectedCells(page)).toEqual([]);
  });

  test("a pasted code is cleaned, with or without the dash", async ({ page }) => {
    await open(page, "primitives-codeinput--room-code");
    await tapCell(page, 0);
    await page.keyboard.insertText("8qn-h4");
    expect(await shown(page)).toBe("8QNH4");
    expect(await selection(input(page))).toEqual([5, 5]);
    await page.keyboard.press(SELECT_ALL);
    await page.keyboard.insertText("K7Q9X");
    expect(await shown(page)).toBe("K7Q9X");
    expect(await input(page).inputValue()).toBe("K7Q9X");

    // The printed code of eight, in two groups.
    await open(page, "primitives-codeinput--grouped-code");
    await tapCell(page, 0);
    await page.keyboard.press(SELECT_ALL);
    await page.keyboard.insertText("8QN4-H4GT");
    expect(await shown(page)).toBe("8QN4H4GT");
    expect(await input(page).inputValue()).toBe("8QN4H4GT");
    expect(await selection(input(page))).toEqual([8, 8]);
  });

  test("a change in the middle keeps the caret in place", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("1234");
    await toStart(page);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    // A dash typed in the middle is dropped and the caret does not move.
    await page.keyboard.insertText("-");
    expect(await shown(page)).toBe("1234");
    expect(await selection(input(page))).toEqual([2, 2]);
    await page.keyboard.insertText("9");
    expect(await shown(page)).toBe("12934");
    expect(await selection(input(page))).toEqual([3, 3]);
    await page.keyboard.insertText("8");
    expect(await shown(page)).toBe("129834");
    expect(await selection(input(page))).toEqual([4, 4]);
    await page.keyboard.press("Backspace");
    expect(await shown(page)).toBe("12934");
    expect(await selection(input(page))).toEqual([3, 3]);
    await expect(cell(page, 3)).toHaveAttribute("data-active");
  });

  test("a keyboard that composes is not cut off, and the cells follow it", async ({ page }) => {
    await open(page, "primitives-codeinput--room-code");
    await tapCell(page, 0);
    // What Gboard does for a word: composition events, and the text in the input is in flux.
    const state = await input(page).evaluate(async (el: HTMLInputElement) => {
      el.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      const steps: string[] = [];
      for (const text of ["k", "k7", "k7q"]) {
        el.value = text;
        el.setSelectionRange(text.length, text.length);
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertCompositionText",
            data: text,
            isComposing: true,
          }),
        );
        await new Promise((done) => setTimeout(done));
        steps.push(
          `${el.value}|${
            [...document.querySelectorAll(".cell")].map((c) =>
              c.textContent?.trim()
            ).join("")
          }`,
        );
      }
      return steps;
    });
    // The input keeps what the keyboard wrote; the cells show it cleaned.
    expect(state).toEqual(["k|K", "k7|K7", "k7q|K7Q"]);
    await input(page).evaluate((el: HTMLInputElement) => {
      el.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "k7q" }),
      );
    });
    await expect(input(page)).toHaveValue("K7Q");
    expect(await selection(input(page))).toEqual([3, 3]);
    await page.keyboard.insertText("9");
    expect(await shown(page)).toBe("K7Q9");
  });

  test("a real composition (CDP) keeps the caret and the cells", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Only Chromium has the IME protocol");
    await open(page, "primitives-codeinput--room-code");
    await tapCell(page, 0);
    const client = await page.context().newCDPSession(page);
    await client.send("Input.imeSetComposition", {
      text: "k7",
      selectionStart: 2,
      selectionEnd: 2,
    });
    await expect.poll(() => shown(page)).toBe("K7");
    await client.send("Input.imeSetComposition", {
      text: "k7q",
      selectionStart: 3,
      selectionEnd: 3,
    });
    await expect.poll(() => shown(page)).toBe("K7Q");
    await client.send("Input.insertText", { text: "k7q" });
    await expect(input(page)).toHaveValue("K7Q");
    expect(await selection(input(page))).toEqual([3, 3]);
    await expect(cell(page, 3)).toHaveAttribute("data-active");
  });

  test("the text of the input lies on the cells", async ({ page }) => {
    await open(page, "primitives-codeinput--default");
    await tapCell(page, 0);
    await input(page).pressSequentially("123456");
    // The handles of the platform are drawn where the text is: on the cells.
    const offsets = await page.evaluate(() => {
      const el = document.querySelector<HTMLInputElement>("input.real")!;
      const cells = [...document.querySelectorAll(".cell")].map((c) =>
        c.getBoundingClientRect()
      );
      const range = document.createRange();
      // A mirror of the input: the same font and spacing, one span per character.
      const style = getComputedStyle(el);
      const mirror = document.createElement("div");
      mirror.style.cssText =
        `position:fixed;white-space:pre;font-family:${style.fontFamily};font-size:${style.fontSize};letter-spacing:${style.letterSpacing};padding-left:${style.paddingLeft};left:${el.getBoundingClientRect().left}px;top:0`;
      mirror.innerHTML = [...el.value].map((c) => `<span>${c}</span>`).join("");
      document.body.append(mirror);
      const centres = [...mirror.children].map((s) => {
        range.selectNodeContents(s);
        const r = range.getBoundingClientRect();
        // The box of a character includes the letter spacing after it.
        return r.left + (r.width - parseFloat(style.letterSpacing)) / 2;
      });
      mirror.remove();
      return centres.map((x, i) =>
        Math.abs(x - (cells[i]!.left + cells[i]!.width / 2))
      );
    });
    for (const drift of offsets) expect(drift, offsets.join()).toBeLessThan(3);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`caret and selection, ${theme}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, "primitives-codeinput--grouped-code", { theme });
      await tapCell(page, 1);
      await page.screenshot({
        path: testInfo.outputPath(`code-selected-cell-${theme}.png`),
      });
      await toStart(page);
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await page.screenshot({
        path: testInfo.outputPath(`code-caret-${theme}.png`),
      });
      await page.keyboard.press(SELECT_ALL);
      await expect.poll(() => selectedCells(page)).toEqual([0, 1, 2, 3, 4, 5]);
      await page.screenshot({
        path: testInfo.outputPath(`code-select-all-${theme}.png`),
      });
    });
  }
});
