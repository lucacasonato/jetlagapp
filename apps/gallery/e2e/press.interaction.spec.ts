import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Press feedback and look scoping of Pressable (04 §3.2). The ripple needs
// motion, so these tests turn the reduced-motion default of the config off.
// Chromium only: the Web Animations behaviour is the same in every engine and
// the suite should stay quick.
test.skip(
  ({ browserName }) => browserName !== "chromium",
  "press feedback is checked in Chromium",
);

const SIZE = [800, 900] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals>,
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals, viewport: SIZE },
  );
}

test.describe("Android ripple", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  test("starts at the pointer and goes away after release", async ({ page }) => {
    await open(page, "foundations-pressable--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    const x = box.x + 12;
    const y = box.y + 10;
    const ripples = button.locator(".wp-ripple");
    await expect(ripples).toHaveCount(0);

    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(ripples).toHaveCount(1);
    // The ripple grows around the pointer, not around the centre.
    await expect
      .poll(async () => {
        const r = (await ripples.boundingBox())!;
        return [
          Math.round(r.x + r.width / 2 - x),
          Math.round(r.y + r.height / 2 - y),
        ];
      })
      .toEqual([0, 0]);

    // Held: it stays. Released: it finishes, fades, and is removed.
    await page.mouse.up();
    await expect(ripples).toHaveCount(0);
  });

  test("a quick tap and several presses each make a ripple", async ({ page }) => {
    await open(page, "foundations-pressable--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const ripples = button.locator(".wp-ripple");
    await button.click();
    await button.click();
    await expect(ripples).toHaveCount(2);
    await expect(ripples).toHaveCount(0);
  });

  test("the keyboard starts it from the centre", async ({ page }) => {
    await open(page, "foundations-pressable--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await button.focus();
    await page.keyboard.down("Enter");
    const ripples = button.locator(".wp-ripple");
    await expect(ripples).toHaveCount(1);
    const r = (await ripples.boundingBox())!;
    expect(Math.abs(r.x + r.width / 2 - (box.x + box.width / 2))).toBeLessThan(
      2,
    );
    await page.keyboard.up("Enter");
  });

  test("reduced motion has no ripple", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "foundations-pressable--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    await button.click();
    await expect(button.locator(".wp-ripple")).toHaveCount(0);
  });
});

test.describe("iOS fade", () => {
  test("is held while pressed and cancelled by moving off", async ({ page }) => {
    await open(page, "foundations-pressable--default", { look: "ios" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-held", "true");
    await page.mouse.move(box.x - 40, box.y - 40);
    await expect(button).not.toHaveAttribute("data-held", "true");
    await page.mouse.up();
  });

  test("a quick tap is still shown for the minimum time, then released", async ({ page }) => {
    await open(page, "foundations-pressable--default", { look: "ios" });
    const button = page.getByRole("button", { name: "Ask a question" });
    // Time the fade inside the page, so a slow test runner does not matter.
    await button.evaluate((el) => {
      const w = window as unknown as { __held: number[] };
      w.__held = [];
      let start: number | undefined;
      new MutationObserver(() => {
        const on = el.hasAttribute("data-held");
        if (on && start === undefined) start = performance.now();
        if (!on && start !== undefined) {
          w.__held.push(performance.now() - start);
          start = undefined;
        }
      }).observe(el, { attributes: true, attributeFilter: ["data-held"] });
    });
    await button.click();
    await expect.poll(() =>
      page.evaluate(() =>
        (window as unknown as { __held: number[] }).__held.length
      )
    ).toBe(1);
    const [held] = await page.evaluate(() =>
      (window as unknown as { __held: number[] }).__held
    );
    expect(held).toBeGreaterThanOrEqual(90);
  });
});

test("nested looks: the nearest look wins", async ({ page }) => {
  for (const look of ["ios", "android", "web"] as const) {
    await open(page, "foundations-pressable--looks", { look });
    const buttons = page.getByRole("button");
    await expect(buttons).toHaveCount(3);
    await expect(buttons.nth(0)).toHaveAttribute("data-look", "ios");
    await expect(buttons.nth(1)).toHaveAttribute("data-look", "android");
    await expect(buttons.nth(2)).toHaveAttribute("data-look", "web");
    // The tokens follow too: the web row is not rounded like the iOS one.
    const radius = (index: number) =>
      buttons.nth(index).locator("xpath=..").evaluate((el) =>
        getComputedStyle(el).getPropertyValue("--wp-radius-button")
      );
    expect(await radius(0)).toBe("9999px");
    expect(await radius(2)).toBe("10px");
  }
});

// The shape of a pressed button and the state layer (DS-13b).
const shape = (button: Locator) =>
  button.evaluate((el) =>
    getComputedStyle(el.closest(".wp-button")!).borderTopLeftRadius
  );
const overlay = (button: Locator) =>
  button.evaluate((el) =>
    Number(
      getComputedStyle(el.querySelector(".wp-state-overlay")!).opacity,
    )
  );

test.describe("pressed corners", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  test("Android morphs from the real pill radius on every tap and back", async ({ page }) => {
    await open(page, "primitives-button--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (const _tap of [1, 2, 3]) {
      await page.mouse.down();
      // From half the height (24), never from 9999, down to the pressed radius.
      await expect.poll(async () => parseFloat(await shape(button)))
        .toBeLessThan(
          13,
        );
      await page.mouse.up();
      await expect.poll(async () => await shape(button)).toBe("9999px");
    }
  });

  test("the morph starts at the measured radius", async ({ page }) => {
    await open(page, "primitives-button--default", { look: "android" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    // The first value seen after the press is already at most 24, not 9999.
    const first = await button.evaluate((el) => {
      const w = el.closest(".wp-button")!;
      return new Promise<number>((resolve) =>
        requestAnimationFrame(() =>
          resolve(parseFloat(getComputedStyle(w).borderTopLeftRadius))
        )
      );
    });
    expect(first).toBeLessThanOrEqual(24);
    await page.mouse.up();
  });

  test("iOS dims softly and keeps its shape", async ({ page }) => {
    await open(page, "primitives-button--default", { look: "ios" });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    const opacity = async () =>
      Number(await button.evaluate((el) => getComputedStyle(el).opacity));
    await expect.poll(opacity).toBeLessThan(0.95);
    expect(await opacity()).toBeGreaterThan(0.6);
    expect(await shape(button)).toBe("9999px");
    await page.mouse.up();
  });
});

test.describe("web hover", () => {
  test("a filled button darkens visibly; a busy one ignores hover", async ({ page }) => {
    await open(page, "primitives-button--matrix", { look: "web" });
    const filled = page.getByRole("button", { name: "Ask a question" }).first();
    const box = (await filled.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 20);
    await expect.poll(() => overlay(filled)).toBeGreaterThanOrEqual(0.14);
    const color = await filled.evaluate((el) =>
      getComputedStyle(el.querySelector(".wp-state-overlay")!)
        .backgroundColor
    );
    expect(color).toBe("rgb(0, 0, 0)");

    const busy = page.locator("button[aria-busy=true]").first();
    await busy.scrollIntoViewIfNeeded();
    const b = (await busy.boundingBox())!;
    await page.mouse.move(b.x + 30, b.y + 20);
    await page.mouse.down();
    expect(await overlay(busy)).toBe(0);
    await page.mouse.up();
  });
});

test("the state layer fills the drawn shape of a host", async ({ page }) => {
  await open(page, "foundations-statelayer--shapes", { look: "web" });
  const host = page.locator("label.host[data-shape=pill]").first();
  const [h, layer] = await host.evaluate((el) => {
    const l = el.querySelector(".wp-state-layer")!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return [[r.width, r.height], [l.width, l.height]];
  });
  expect(layer).toEqual(h);
});

// A control that is removed while it has focus: the focus event fires while
// Svelte tears the block down, and the state layer must not write state then.
test("removing a focused pressable raises no error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  for (const look of ["ios", "android", "web"] as const) {
    await open(page, "foundations-pressable--removed-on-press", { look });
    const button = page.getByRole("button", { name: "Ask a question" });
    await button.focus();
    await button.press("Enter");
    await expect(button).toHaveCount(0);
    await expect(page.getByTestId("count")).toContainText("1");
  }
  expect(errors).toEqual([]);
});

test("a control that turns busy under the pointer loses its hover layer", async ({ page }) => {
  for (const look of ["web", "android"] as const) {
    await open(page, "foundations-pressable--busy-on-press", { look });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 20);
    await expect.poll(() => overlay(button)).toBeGreaterThan(0);
    await page.mouse.down();
    await page.mouse.up();
    await expect(button).toHaveAttribute("aria-busy", "true");
    await expect.poll(() => overlay(button)).toBe(0);
    await expect(button.locator(".wp-state-layer")).not.toHaveAttribute(
      "data-hover",
    );
  }
});

test("hover and held press paint the layer, the Android press stays at hover level", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const look of ["web", "android", "ios"] as const) {
    await open(page, "foundations-pressable--default", { look });
    const button = page.getByRole("button", { name: "Ask a question" });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + 30, box.y + 20);
    const layer = button.locator(".wp-state-layer");
    if (look === "ios") {
      await expect(layer).not.toHaveAttribute("data-hover");
    } else {
      await expect(layer).toHaveAttribute("data-hover", "");
      await expect.poll(() => overlay(button)).toBeCloseTo(0.08, 2);
    }
    await page.mouse.down();
    if (look !== "ios") await expect(layer).toHaveAttribute("data-press", "");
    if (look === "web") {
      await expect.poll(() => overlay(button)).toBeCloseTo(0.12, 2);
    }
    if (look === "android") {
      await expect.poll(() => overlay(button)).toBeCloseTo(0.08, 2);
    }
    if (look === "ios") {
      await expect(button).toHaveAttribute("data-held", "true");
    }
    await page.mouse.up();
  }
});
