import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Gestures of the media viewer: swipe down or up to dismiss, swipe sideways
// to page, pinch zoom's full-bleed picture and the touch screen's controls.
// The drags are pointer events with `pointerType: "touch"` sent to the
// viewer's surface, one animation frame apart, so they run the same way in
// every engine (only Chromium can send real touches). Each test waits on page
// state, never on a timer.

const PHONE = [390, 844] as const;
type Pt = readonly [number, number];

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "ios", ...globals }, viewport: PHONE },
  );
  await page.evaluate(() => (globalThis.__haptics = []));
}

const viewer = (page: Page) =>
  page.getByRole("dialog", { name: "Media viewer" });
const dots = (page: Page) =>
  viewer(page).getByRole("group", { name: /^(Photo|Video) \d+ of \d+$/ });
const played = (page: Page) => page.evaluate(() => globalThis.__haptics ?? []);

/** `n` points on the way from `a` to `b`, `b` included. */
function line(a: Pt, b: Pt, n: number): Pt[] {
  return Array.from({ length: n }, (_, i): Pt => [
    a[0] + ((b[0] - a[0]) * (i + 1)) / n,
    a[1] + ((b[1] - a[1]) * (i + 1)) / n,
  ]);
}

/**
 * One finger: lands on the first point, moves to each of the others a frame
 * apart, and lifts there unless `lift` is false. Without `land`, it was
 * already down and moves on from where the last call left it.
 */
async function finger(
  page: Page,
  path: readonly Pt[],
  options: { land?: boolean; lift?: boolean; on?: string } = {},
): Promise<void> {
  const { land = true, lift = true, on = ".viewer .stage" } = options;
  await page.evaluate(async ({ path, land, lift, on }) => {
    const stage = document.querySelector(on)!;
    const send = (type: string, [x, y]: readonly [number, number]) =>
      stage.dispatchEvent(
        new PointerEvent(type, {
          pointerType: "touch",
          pointerId: 41,
          isPrimary: true,
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
        }),
      );
    // A frame at least 24 ms after the last, so a loaded machine that
    // delivers several frames at once cannot turn a slow drag into a flick.
    let last = performance.now();
    const frame = async () => {
      do {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      } while (performance.now() - last < 24);
      last = performance.now();
    };
    const [first, ...rest] = path as [number, number][];
    if (land) send("pointerdown", first!);
    for (const point of land ? rest : path) {
      await frame();
      send("pointermove", point);
    }
    if (lift) {
      await frame();
      send("pointerup", path.at(-1)!);
    }
  }, { path, land, lift, on });
}

const MIDDLE: Pt = [195, 420];

/** A slow drag, so it is nowhere near a flick. */
const drag = (from: Pt, by: Pt, frames = 12): Pt[] => [
  from,
  ...line(from, [from[0] + by[0], from[1] + by[1]], frames),
];

test.describe("swipe to dismiss", () => {
  test("a drag down past the distance closes it, with a light haptic", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await expect(viewer(page)).toBeVisible();
    await finger(page, drag(MIDDLE, [0, 220]));
    await expect(viewer(page)).toBeHidden();
    expect(await played(page)).toEqual(["impact:light"]);
  });

  test("a drag up closes it too", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [0, -220]));
    await expect(viewer(page)).toBeHidden();
    expect(await played(page)).toEqual(["impact:light"]);
  });

  test("a short drag springs back, and the picture is where it was", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [0, 50]));
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).not.toHaveAttribute("data-gesture", /.+/);
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-drag/);
    expect(await played(page)).toEqual([]);
  });

  test("mid-drag the picture follows the finger while the backdrop and bars fade", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [6, 90]), { lift: false });
    const panel = viewer(page);
    await expect(panel).toHaveAttribute("data-gesture", "dismiss");
    await expect(panel).toHaveAttribute("style", /--wp-drag-y:\s*90px/);
    await expect(panel).toHaveAttribute("style", /--wp-drag-x:\s*6px/);
    await expect(panel).toHaveAttribute(
      "style",
      /--wp-drag-backdrop:\s*0\.\d+/,
    );
    // The bars are hidden for the whole drag, so it never slides under them.
    await expect(panel).toHaveAttribute("style", /--wp-drag-chrome:\s*0;/);
    await expect(panel.locator(".top")).toHaveCSS("opacity", "0");
    await expect(panel.locator(".bottom")).toHaveCSS("opacity", "0");
    // Reduced motion (the tests' default) keeps the size.
    await expect(panel).toHaveAttribute("style", /--wp-drag-scale:\s*1;/);
    // Let go early: back to rest.
    await finger(page, [[MIDDLE[0] + 6, MIDDLE[1] + 90]], { land: false });
    await expect(panel).not.toHaveAttribute("style", /--wp-drag/);
    // And back when the drag was let go early.
    await expect(panel.locator(".top")).toHaveCSS("opacity", "1");
    await expect(panel.locator(".bottom")).toHaveCSS("opacity", "1");
  });

  test("the picture scales as it goes, unless motion is reduced", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [0, 150]), { lift: false });
    await expect(viewer(page)).toHaveAttribute(
      "style",
      /--wp-drag-scale:\s*0\.\d+/,
    );
  });

  test("zoomed in, a drag pans the picture and does not close it", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await finger(page, drag(MIDDLE, [0, 100]));
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).not.toHaveAttribute("data-gesture", /.+/);
    await expect(page.getByRole("img")).toHaveAttribute(
      "style",
      /--wp-zoom-y:\s*[1-9]/,
    );
    expect(await played(page)).toEqual([]);
  });

  test("a video drags away too, but not from its controls", async ({ page }) => {
    await open(page, "media-mediaviewer--video");
    const video = viewer(page).locator("video");
    await expect(video).toBeVisible();
    const box = (await video.boundingBox())!;
    // From the bottom of the player: that is the scrubber.
    await finger(page, drag([195, box.y + box.height - 20], [0, -220]), {
      on: ".viewer video",
    });
    await expect(viewer(page)).toBeVisible();
    await finger(page, drag([195, box.y + 60], [0, 220]), {
      on: ".viewer video",
    });
    await expect(viewer(page)).toBeHidden();
  });

  test("Escape still closes it, with no haptic", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.keyboard.press("Escape");
    await expect(viewer(page)).toBeHidden();
    expect(await played(page)).toEqual([]);
  });

  test("with motion, it flies to its thumbnail and then closes", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await open(page, "media-mediaviewer--thumbnail");
    await page.getByRole("button", { name: "Open media" }).click();
    await expect(viewer(page)).toBeVisible();
    await finger(page, drag(MIDDLE, [0, 220]));
    await expect(viewer(page)).toHaveAttribute("data-settle", "fly");
    await expect(viewer(page)).toBeHidden();
    expect(await played(page)).toEqual(["impact:light"]);
  });
});

test.describe("swipe to page", () => {
  test("a swipe left settles on the next picture, with a selection haptic", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await expect(viewer(page)).toContainText("1 of 4");
    await finger(page, drag(MIDDLE, [-220, 0]));
    await expect(viewer(page)).toContainText("2 of 4");
    await expect(
      viewer(page).getByRole("img", { name: "narrow city street" }),
    ).toBeVisible();
    await expect(dots(page)).toHaveAccessibleName("Photo 2 of 4");
    // The neighbours leave the page once it has settled.
    await expect(viewer(page).locator(".slide")).toHaveCount(1);
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-pager-x/);
    expect(await played(page)).toEqual(["selection"]);
  });

  test("a swipe right goes back", async ({ page }) => {
    await open(page, "media-mediaviewer--many");
    await expect(dots(page)).toHaveAccessibleName("Photo 6 of 12");
    await finger(page, drag(MIDDLE, [220, 0]));
    await expect(dots(page)).toHaveAccessibleName("Photo 5 of 12");
    await finger(page, drag(MIDDLE, [-220, 0]));
    await expect(dots(page)).toHaveAccessibleName("Photo 6 of 12");
    expect(await played(page)).toEqual(["selection", "selection"]);
  });

  test("mid-swipe the neighbour is beside the picture and follows the finger", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [-120, 0]), { lift: false });
    await expect(viewer(page)).toHaveAttribute("data-gesture", "page");
    await expect(viewer(page)).toHaveAttribute(
      "style",
      /--wp-pager-x:\s*-120px/,
    );
    await expect(viewer(page).locator(".slide")).toHaveCount(2);
    // Past the distance it is the next one; let go short of it and it is not.
    await finger(page, [[MIDDLE[0] - 120, MIDDLE[1]]], { land: false });
    await expect(viewer(page)).toContainText("2 of 4");
  });

  test("a short swipe springs back to the same picture", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [-40, 0]));
    await expect(viewer(page)).toContainText("1 of 4");
    await expect(viewer(page).locator(".slide")).toHaveCount(1);
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-pager-x/);
    expect(await played(page)).toEqual([]);
  });

  test("before the first picture it rubber-bands and stays", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [250, 0]), { lift: false });
    const style = await viewer(page).getAttribute("style");
    const pulled = Number(
      /--wp-pager-x:\s*(-?[\d.]+)px/.exec(style ?? "")?.[1],
    );
    expect(pulled).toBeGreaterThan(0);
    // It follows, but with resistance, and never a whole page.
    expect(pulled).toBeLessThan(250);
    expect(pulled).toBeLessThan(390);
    await finger(page, [[MIDDLE[0] + 250, MIDDLE[1]]], { land: false });
    await expect(viewer(page)).toContainText("1 of 4");
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-pager-x/);
    expect(await played(page)).toEqual([]);
  });

  test("after the last picture it rubber-bands and stays", async ({ page }) => {
    await open(page, "media-mediaviewer--withheld");
    await expect(viewer(page)).toContainText("4 of 4");
    await finger(page, drag(MIDDLE, [-250, 0]));
    await expect(viewer(page)).toContainText("4 of 4");
    expect(await played(page)).toEqual([]);
  });

  test("the first movement locks the axis: a vertical drag does not page, nor a sideways one dismiss", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    // Down first, then far to the side: still a dismiss drag, and it follows both.
    const side: Pt = [MIDDLE[0] - 200, MIDDLE[1] + 30];
    await finger(page, [
      ...drag(MIDDLE, [0, 20], 8),
      ...line([MIDDLE[0], MIDDLE[1] + 20], side, 12),
    ], { lift: false });
    await expect(viewer(page)).toHaveAttribute("data-gesture", "dismiss");
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-pager-x/);
    await finger(page, [[MIDDLE[0], MIDDLE[1] + 30]], { land: false });
    await expect(viewer(page)).toContainText("1 of 4");
    // Sideways first, then down: a page drag, and it does not start a dismiss.
    const down: Pt = [MIDDLE[0] - 30, MIDDLE[1] + 300];
    await finger(page, [
      ...drag(MIDDLE, [-20, 0], 8),
      ...line([MIDDLE[0] - 20, MIDDLE[1]], down, 16),
    ], { lift: false });
    await expect(viewer(page)).toHaveAttribute("data-gesture", "page");
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-drag/);
    await finger(page, [down], { land: false });
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).toContainText("1 of 4");
  });

  test("zoomed in, a sideways drag pans instead of paging", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await finger(page, drag(MIDDLE, [-120, 0]));
    await expect(viewer(page)).toContainText("1 of 4");
    await expect(page.getByRole("img")).toHaveAttribute(
      "style",
      /--wp-zoom-x:\s*-/,
    );
    expect(await played(page)).toEqual([]);
  });

  test("the arrow keys page, with a haptic, and the dots follow", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await expect(dots(page)).toHaveAccessibleName("Photo 1 of 4");
    await page.keyboard.press("ArrowRight");
    await expect(dots(page)).toHaveAccessibleName("Photo 2 of 4");
    await page.keyboard.press("ArrowRight");
    await expect(viewer(page)).toContainText("3 of 4");
    // The third is a video.
    await expect(dots(page)).toHaveAccessibleName("Video 3 of 4");
    await page.keyboard.press("ArrowLeft");
    await expect(dots(page)).toHaveAccessibleName("Photo 2 of 4");
    expect(await played(page)).toEqual(["selection", "selection", "selection"]);
  });
});

test.describe("page dots", () => {
  test("a short set has a dot for each, and the current one is marked", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const all = dots(page).locator(".dot");
    await expect(all).toHaveCount(4);
    await expect(dots(page).locator(".dot[data-active]")).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await expect(all.nth(1)).toHaveAttribute("data-active", "true");
  });

  test("a long set shows five, the outer ones smaller, and slides along", async ({ page }) => {
    await open(page, "media-mediaviewer--many");
    const all = dots(page).locator(".dot");
    await expect(all).toHaveCount(5);
    const scales = () =>
      all.evaluateAll((nodes) =>
        nodes.map((n) =>
          (n as HTMLElement).style.getPropertyValue("--wp-dot-scale")
        )
      );
    expect(await scales()).toEqual(["0.5", "0.75", "1", "0.75", "0.5"]);
    await expect(all.nth(2)).toHaveAttribute("data-active", "true");
    await page.keyboard.press("ArrowRight");
    await expect(dots(page)).toHaveAccessibleName("Photo 7 of 12");
    await expect(all).toHaveCount(5);
    await expect(all.nth(2)).toHaveAttribute("data-active", "true");
  });

  test("a single picture has no dots", async ({ page }) => {
    await open(page, "media-mediaviewer--single");
    await expect(viewer(page).locator(".dots")).toHaveCount(0);
  });

  test("a single picture is not paged, and a sideways drag leaves it alone", async ({ page }) => {
    await open(page, "media-mediaviewer--single");
    await finger(page, drag(MIDDLE, [-220, 0]));
    await expect(viewer(page)).toBeVisible();
    await expect(viewer(page)).not.toHaveAttribute("style", /--wp-pager-x/);
  });
});

test.describe("full-bleed zoom", () => {
  const box = (page: Page, selector: string) =>
    page.locator(selector).first().evaluate((node) => {
      const { top, bottom, left, right } = node.getBoundingClientRect();
      return { top, bottom, left, right };
    });

  test("at fit the picture is centred on the screen, with the bars over it, not around it", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await expect(page.getByRole("img")).toBeVisible();
    const image = await box(page, ".viewer .media");
    const screen = await box(page, ".viewer .stage");
    const top = await box(page, ".viewer .top");
    const bottom = await box(page, ".viewer .bottom");
    // Centred on the screen, not on the room between the bars.
    expect(
      Math.abs((image.top + image.bottom) - (screen.top + screen.bottom)),
    ).toBeLessThanOrEqual(1);
    expect(image.left).toBeGreaterThanOrEqual(screen.left);
    expect(image.right).toBeLessThanOrEqual(screen.right);
    // The bars are translucent overlays on the screen, not a frame for it.
    expect(top.top).toBeLessThanOrEqual(screen.top + 1);
    expect(bottom.bottom).toBeGreaterThanOrEqual(screen.bottom - 1);
    for (const bar of [".top", ".bottom"]) {
      const alpha = await page.locator(`.viewer ${bar}`).evaluate((node) => {
        const color = getComputedStyle(node).backgroundColor;
        const match = /\/\s*([\d.]+)\s*\)|,\s*([\d.]+)\s*\)$/.exec(color);
        return match === null ? 1 : Number(match[1] ?? match[2]);
      });
      expect(alpha).toBeGreaterThan(0);
      expect(alpha).toBeLessThan(1);
    }
  });

  test("zoomed in it goes edge to edge, under the bars, which stay over it", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await expect(page.getByRole("img")).toHaveAttribute(
      "style",
      /--wp-zoom-scale:\s*4/,
    );
    const image = await box(page, ".viewer .media");
    const screen = await box(page, ".viewer .stage");
    const top = await box(page, ".viewer .top");
    const bottom = await box(page, ".viewer .bottom");
    // Past the whole screen, not cut to the box it fits in.
    expect(image.top).toBeLessThan(screen.top);
    expect(image.bottom).toBeGreaterThan(screen.bottom);
    expect(image.left).toBeLessThan(screen.left);
    expect(image.right).toBeGreaterThan(screen.right);
    // The bars are over it.
    expect(image.top).toBeLessThan(top.bottom);
    expect(image.bottom).toBeGreaterThan(bottom.top);
    const over = await page.evaluate(() => {
      const bar = document.querySelector(".viewer .top")!
        .getBoundingClientRect();
      const hit = document.elementFromPoint(bar.left + 4, bar.top + 4);
      return hit?.closest(".top") !== null;
    });
    expect(over).toBe(true);
  });

  test("a drag pans all the way to the edges of the picture", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await page.keyboard.press("+");
    await page.keyboard.press("+");
    await finger(page, drag(MIDDLE, [900, 900], 10));
    const image = await box(page, ".viewer .media");
    const screen = await box(page, ".viewer .stage");
    // Its top left corner reaches the corner of the screen and no further.
    expect(Math.abs(image.left - screen.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(image.top - screen.top)).toBeLessThanOrEqual(1);
    await finger(page, drag(MIDDLE, [-1800, -1800], 10));
    const far = await box(page, ".viewer .media");
    expect(Math.abs(far.right - screen.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(far.bottom - screen.bottom)).toBeLessThanOrEqual(1);
  });

  test("a tap shows and hides the bars", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    const close = viewer(page).getByRole("button", { name: "Close" });
    await expect(close).toBeVisible();
    await page.locator(".viewer .media").click();
    await expect(viewer(page)).toHaveAttribute("data-chrome", "hidden");
    await expect(viewer(page).locator(".top")).toHaveCSS("opacity", "0");
    await expect(viewer(page).locator(".top")).toHaveAttribute("inert", "");
    await page.locator(".viewer .media").click();
    await expect(viewer(page)).not.toHaveAttribute("data-chrome", /.+/);
    await expect(viewer(page).locator(".top")).toHaveCSS("opacity", "1");
    await expect(close).toBeVisible();
  });

  test("a drag away is not a tap", async ({ page }) => {
    await open(page, "media-mediaviewer--open");
    await finger(page, drag(MIDDLE, [0, 40]));
    await expect(viewer(page)).not.toHaveAttribute("data-chrome", /.+/);
  });
});

test.describe("on a touch screen", () => {
  // The input decides, not the user agent: a coarse pointer with no hover.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const real = globalThis.matchMedia.bind(globalThis);
      globalThis.matchMedia = (query: string) =>
        /pointer:\s*fine|hover:\s*hover/.test(query)
          ? ({
            matches: false,
            media: query,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
            addListener() {},
            removeListener() {},
            dispatchEvent: () => false,
          } as MediaQueryList)
          : real(query);
    });
  });

  test("there are no zoom buttons, and no previous and next", async ({ page }) => {
    await open(page, "media-mediaviewer--open", { look: "web" });
    await expect(viewer(page).getByRole("img")).toBeVisible();
    await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Zoom out" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Previous" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Next", exact: true }))
      .toHaveCount(0);
    // Share, save and close stay, and a swipe still pages.
    await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
    await finger(page, drag(MIDDLE, [-220, 0]));
    await expect(viewer(page)).toContainText("2 of 4");
  });

  test("a double tap still zooms", async ({ page }) => {
    await open(page, "media-mediaviewer--open", { look: "web" });
    await page.getByRole("img").dblclick();
    await expect(page.getByRole("img")).toHaveAttribute(
      "style",
      /--wp-zoom-scale:\s*2/,
    );
  });
});

test.describe("with a mouse", () => {
  test("the web look has zoom buttons, arrows, and text share and save", async ({ page }) => {
    await open(page, "media-mediaviewer--open", { look: "web" });
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Next", exact: true }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Share" })).toHaveText(
      "Share",
    );
    await expect(page.getByRole("button", { name: "Save" })).toHaveText("Save");
  });
});

test.describe("phone looks", () => {
  for (const look of ["ios", "android"] as const) {
    test(`${look}: no arrows or zoom buttons even with a mouse, and icon share and save`, async ({ page }) => {
      await open(page, "media-mediaviewer--open", { look });
      await expect(viewer(page).getByRole("img")).toBeVisible();
      await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(
        0,
      );
      await expect(page.getByRole("button", { name: "Zoom out" })).toHaveCount(
        0,
      );
      await expect(page.getByRole("button", { name: "Previous" })).toHaveCount(
        0,
      );
      await expect(page.getByRole("button", { name: "Next", exact: true }))
        .toHaveCount(0);
      // Icons, named for assistive technology, with no text in them.
      for (const name of ["Share", "Save"]) {
        const button = viewer(page).getByRole("button", { name });
        await expect(button).toBeVisible();
        await expect(button.locator("svg")).toHaveCount(1);
        await expect(button).toHaveText("");
      }
      // Swipe and pinch are how it moves: a swipe still pages.
      await finger(page, drag(MIDDLE, [-220, 0]));
      await expect(viewer(page)).toContainText("2 of 4");
    });
  }
});

test.describe("real touch emulation", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "only Chromium can emulate a touch device",
  );
  test.use({ hasTouch: true, isMobile: true });

  test("a coarse pointer has no zoom buttons", async ({ page }) => {
    await open(page, "media-mediaviewer--open", { look: "web" });
    await expect(viewer(page).getByRole("img")).toBeVisible();
    await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Zoom out" })).toHaveCount(0);
  });
});
