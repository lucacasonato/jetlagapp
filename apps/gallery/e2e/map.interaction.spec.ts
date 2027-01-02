import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  expectAccessible,
  NO_WEBGL2,
  open,
  openSummary,
  PHONE,
  plain,
  ready,
} from "./map-helpers.ts";
import { holdMapLibre, newGalleryContext } from "./stories.ts";

// Interaction tests for the map components (DS-10a). They run the real
// MapLibre surface on the Monaco fixture map: the layers a map has, the
// legend and layer list, the controls per look, the player ages and what a
// seeker never gets. WebGL runs in software here, so nothing asserts speed.
//
// One map costs seconds of CPU in software GL, so the file starts as few as it
// can:
// - the checks that only need the DOM around a map (the summary, the legend,
//   the notices) run with MapLibre held back, and never draw one;
// - the checks of the default map share one page and one map;
// - the other maps are each opened once, and axe runs over each of them
//   while they are up, because axe cannot see them in the a11y suite (it holds
//   MapLibre back as well).

test.describe.configure({ timeout: 60_000 });

// The checks of the default map, one page and one map for all of them. Each
// leaves the page usable for the next, and the order is the order of state.
test.describe("The default map", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  // Not made when the browser skips the group.
  let context: BrowserContext | undefined;
  let page: Page;
  const errors: string[] = [];

  test.beforeAll(async ({ browser }, { project }) => {
    context = await newGalleryContext(browser, project);
    page = await context.newPage();
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await open(page, "map-mapview--default");
    await ready(page);
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("draws the Monaco map with the basemap and names the canvas", async () => {
    const view = page.locator("[data-map-state]");
    await expect(view).toHaveAttribute("data-map-state", "ready");
    await expect(view).toHaveAttribute("data-theme-drawn", "light");
    // The canvas is a named region the keyboard can reach, and points at the summary.
    const canvas = view.locator("canvas");
    await expect(canvas).toHaveAttribute("aria-label", "Game map");
    await expect(canvas).toHaveAttribute("tabindex", "0");
    await expect(canvas).toHaveAttribute("aria-describedby", /.+/);
    // Every image a layer names was drawn.
    expect(errors.filter((w) => /image|style/i.test(w))).toEqual([]);
  });

  test("has no accessibility violations with the map drawn", async () => {
    await expectAccessible(page);
  });

  test("the summary says what the map shows, player by player", async () => {
    const summary = await openSummary(page);
    await expect(summary).toContainText("The map shows 83 stations.");
    await expect.poll(plain(summary)).toContain(
      "You, seeker, location is live",
    );
    await expect.poll(plain(summary)).toContain(
      "Tobias, seeker, location is 45 seconds old",
    );
    await expect.poll(plain(summary)).toContain(
      "Mira, seeker, location is 2 minutes old, may be out of date",
    );
    await expect.poll(plain(summary)).toContain("Jonas, seeker, last seen at");
  });

  test("a seeker's map has no hiding zone", async () => {
    const summary = await openSummary(page);
    await expect(summary).toContainText("Revealed zone, radius");
    await expect(summary).not.toContainText("Your hiding zone");
    await expect(summary).not.toContainText("Possible hiding zone");
  });

  test("the web look has zoom buttons and they move the map", async () => {
    const view = page.locator("[data-map-state]");
    const before = Number(await view.getAttribute("data-zoom"));
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(async () => Number(await view.getAttribute("data-zoom")))
      .toBeGreaterThan(before + 0.5);
    await page.getByRole("button", { name: "Show the whole game area" })
      .click();
    await expect.poll(async () => Number(await view.getAttribute("data-zoom")))
      .toBeLessThan(before + 0.5);
  });

  test("the scale bar is named for screen readers and changes with the zoom", async () => {
    const scale = page.locator("[data-scale-bar]");
    await expect(scale).toBeVisible();
    // The picture is hidden; the element carries the scale as its name.
    await expect(scale).toHaveAttribute("role", "img");
    await expect(scale).toHaveAttribute(
      "aria-label",
      /^Map scale: \d+ (meters|kilometers)$/,
    );
    await expect(scale.locator("[aria-hidden=true]")).toHaveCount(1);
    const first = await scale.getAttribute("data-scale");
    const name = await scale.getAttribute("aria-label");
    // Two levels in is a quarter of the ground per pixel: another round step.
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => scale.getAttribute("data-scale")).not.toBe(first);
    expect(await scale.getAttribute("aria-label")).not.toBe(name);
    // Metric by default: metres or kilometres, never feet or miles.
    await expect(scale).toContainText(/^\d+ (m|km)\s*$/);
    await page.getByRole("button", { name: "Show the whole game area" })
      .click();
    await expect.poll(() => scale.getAttribute("data-scale")).toBe(first);
  });

  test("the scale bar stays clear of the credit and the controls", async () => {
    const scale = (await page.locator("[data-scale-bar]").boundingBox())!;
    const credit = (await page.locator(".credits").boundingBox())!;
    const controls = (await page.getByRole("group", { name: "Map controls" })
      .first().boundingBox())!;
    const clear = (a: typeof scale, b: typeof scale) =>
      a.x + a.width <= b.x || b.x + b.width <= a.x ||
      a.y + a.height <= b.y || b.y + b.height <= a.y;
    expect(clear(scale, credit), "credit").toBe(true);
    expect(clear(scale, controls), "controls").toBe(true);
  });

  test("the location button follows, and a drag of the map ends it", async () => {
    const locate = page.getByRole("button", { name: "Follow my location" });
    await locate.click();
    const stop = page.getByRole("button", {
      name: "Stop following my location",
    });
    await expect(stop).toHaveAttribute("aria-pressed", "true");
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + 300, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 380, box.y + 340, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByRole("button", { name: "Follow my location" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  test("the layer list switches layers and the legend follows", async () => {
    await page.getByRole("button", { name: "Legend" }).click();
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).not.toContainText("Museums");
    // Opening the layer list closes the legend.
    await page.getByRole("button", { name: "Layers" }).click();
    await expect(legend).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Museums/ }).check();
    await expect(page.getByRole("checkbox", { name: /Museums/ })).toBeChecked();
    // Escape closes the popover and keeps the choice.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("checkbox", { name: /Museums/ })).toHaveCount(
      0,
    );
    // Focus is back on the layers button, whose tooltip covers the next
    // button: go on with the keyboard.
    await page.getByRole("button", { name: "Legend" }).focus();
    await page.keyboard.press("Enter");
    await expect(legend).toContainText("Museums");
  });

  test("the OpenStreetMap credit is always on the map, the rest one press away", async () => {
    await expect(page.getByText("© OpenStreetMap contributors").first())
      .toBeVisible();
    await page.getByRole("button", { name: "Credits" }).click();
    const credits = page.getByRole("complementary");
    await expect(credits.getByRole("heading", { name: "Map data" }))
      .toBeVisible();
    await expect(credits.getByText(/Protomaps/).first()).toBeVisible();
    await expect(credits.getByText(/Copernicus/).first()).toBeVisible();
    await expect(credits.getByText(/^Licence: /).first()).toBeVisible();
  });
});

// Each of these needs a map of its own: another theme, look or data. Axe runs
// over the ones that look different from the default map.
/**
 * Waits until the map has taken its size beside the details panel (the
 * canvas follows the frame a frame later) and drawn there.
 */
async function steady(page: Page): Promise<void> {
  const view = page.locator("[data-map-state]");
  const canvas = page.locator("canvas").first();
  await expect.poll(async () => {
    const [v, c] = await Promise.all([
      view.boundingBox(),
      canvas.boundingBox(),
    ]);
    return v !== null && c !== null && Math.abs(v.width - c.width) < 1;
  }).toBe(true);
  await expect(view).toHaveAttribute("data-settled", "true");
}

test.describe("Other maps", () => {
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("follows the theme", async ({ page }) => {
    await open(page, "map-mapview--default", { theme: "dark" });
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-theme-drawn",
      "dark",
    );
    await expectAccessible(page);
  });

  test("the imperial setting shows feet and miles on the scale bar", async ({ page }) => {
    await open(page, "map-mapview--default", { units: "imperial" });
    await ready(page);
    const scale = page.locator("[data-scale-bar]");
    await expect(scale).toHaveAttribute("data-scale", /^[\d.]+ (ft|mi)$/);
    await expect(scale).toContainText(/^[\d.,½]+ (ft|mi)\s*$/);
    await expect(scale).toHaveAttribute(
      "aria-label",
      /^Map scale: [\d.,½]+ (feet|foot|miles?)$/,
    );
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(scale).toHaveAttribute("data-scale", /^[\d.]+ ft$/);
    await expect(scale).toContainText(/^\d+ ft\s*$/);
  });

  test("on a phone the scale bar sits above the credit and clear of the controls", async ({ page }) => {
    await open(page, "map-mapview--default", { look: "ios" }, PHONE);
    await ready(page);
    const scale = (await page.locator("[data-scale-bar]").boundingBox())!;
    const credit = (await page.locator(".credits").boundingBox())!;
    const controls = (await page.getByRole("group", { name: "Map controls" })
      .first().boundingBox())!;
    const clear = (a: typeof scale, b: typeof scale) =>
      a.x + a.width <= b.x || b.x + b.width <= a.x ||
      a.y + a.height <= b.y || b.y + b.height <= a.y;
    expect(clear(scale, credit), "credit").toBe(true);
    expect(clear(scale, controls), "controls").toBe(true);
    expect(scale.y + scale.height).toBeLessThanOrEqual(credit.y + 1);
  });

  for (
    const [story, look] of [["in-the-shell", "web"], [
      "in-the-shell",
      "android",
    ], ["under-native-tab-bar", "ios"]] as const
  ) {
    test(`${look}, ${story}: the fit centres the area in the free part of the map`, async ({ page }) => {
      await open(page, `map-mapview--${story}`, { look }, PHONE);
      await ready(page);
      await page.getByRole("button", { name: "Show the whole game area" })
        .click();
      const view = page.locator("[data-map-state]");
      await expect(view).toHaveAttribute("data-settled", "true");
      const frame = () =>
        view.evaluate((v) => {
          const r = v.getBoundingClientRect();
          const nums = (a: string) =>
            (v.getAttribute(a) ?? "").split(" ").map(Number);
          const overlays = [...v.querySelectorAll("[data-map-overlay]")]
            .map((e) => e.getBoundingClientRect())
            .filter((b) => b.width > 0 && b.height > 0)
            .map((
              b,
            ) => [
              b.left - r.left,
              b.top - r.top,
              b.right - r.left,
              b.bottom - r.top,
            ]);
          const canvas = v.querySelector("canvas")!.getBoundingClientRect();
          const bar = document.querySelector(
            "[data-native-simulation] .native, nav.bar",
          );
          return {
            area: nums("data-area-box"),
            free: nums("data-free-box"),
            overlays,
            canvasBottom: canvas.bottom,
            barTop: bar?.getBoundingClientRect().top,
            // The bottom edge of the simulated screen.
            height: document.querySelector("[data-native-simulation]")
              ?.getBoundingClientRect().bottom ?? innerHeight,
          };
        });
      await expect(async () => {
        const { area, free, overlays } = await frame();
        const [al, at, ar, ab] = area as [number, number, number, number];
        const [fl, ft, fr, fb] = free as [number, number, number, number];
        const m = {
          left: al - fl,
          right: fr - ar,
          top: at - ft,
          bottom: fb - ab,
        };
        expect(Math.abs(m.left - m.right), JSON.stringify(m))
          .toBeLessThanOrEqual(3);
        expect(Math.abs(m.top - m.bottom), JSON.stringify(m))
          .toBeLessThanOrEqual(3);
        expect(Math.min(...Object.values(m)), JSON.stringify(m))
          .toBeGreaterThanOrEqual(11);
        expect(Math.min(...Object.values(m)), JSON.stringify(m))
          .toBeLessThanOrEqual(17);
        for (
          const [l, t, r, b] of overlays as [number, number, number, number][]
        ) {
          const clear = r <= al + 3 || ar <= l + 3 || b <= at + 3 ||
            ab <= t + 3;
          expect(
            clear,
            `an overlay at ${[l, t, r, b].join(",")} covers the area`,
          ).toBe(true);
        }
      }).toPass({ timeout: 10_000 });
      await expect(page.locator("[data-scale-bar]")).toBeVisible();
      const { canvasBottom, barTop, height } = await frame();
      const scale = (await page.locator("[data-scale-bar]").boundingBox())!;
      const credit = (await page.locator(".credits").boundingBox())!;
      if (look === "ios") {
        // The map runs on under the floating bar to the bottom edge; the
        // credits sit above it.
        expect(canvasBottom).toBeGreaterThanOrEqual(height - 1);
        expect(credit.y + credit.height).toBeLessThanOrEqual(barTop! + 1);
      } else {
        expect(canvasBottom).toBeLessThanOrEqual(barTop! + 1);
      }
      expect(scale.y + scale.height).toBeLessThanOrEqual(credit.y + 1);
    });
  }

  test("the legend panel opens above the scale bar, not over it", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
    await page.getByRole("button", { name: "Legend" }).click();
    const legend = page.getByRole("region", { name: "Legend" }).first();
    await expect(legend).toBeVisible();
    const box = (await legend.boundingBox())!;
    const scale = (await page.locator("[data-scale-bar]").boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(scale.y + 1);
  });

  test("a phone look has no zoom buttons, and every button has a name", async ({ page }) => {
    await open(page, "map-mapview--default", { look: "ios" }, PHONE);
    await ready(page);
    await expect(page.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
    const group = page.getByRole("group", { name: "Map controls" });
    for (
      const name of [
        "Layers",
        "Legend",
        "Follow my location",
        "Show the whole game area",
      ]
    ) {
      await expect(group.getByRole("button", { name })).toBeVisible();
    }
    await expectAccessible(page);
  });

  test("a tap on another station shows that one's details", async ({ page }) => {
    await open(page, "map-featuredetail--on-the-map");
    await ready(page);
    await steady(page);
    const card = page.getByTestId("feature-detail");
    await expect(card).toContainText("Museum");
    // The camera is on a station, in the middle of the map.
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(card).toContainText("Station");
    await expect(card).not.toContainText("Museum");
  });

  test("on a wide window the details are a side panel at the end, beside the map", async ({ page }) => {
    await open(page, "map-featuredetail--on-the-map");
    await ready(page);
    const panel = page.getByRole("region").filter({
      has: page.getByTestId("feature-detail"),
    });
    await expect(panel).toHaveAttribute("data-layout", "side");
    const map = (await page.locator("[data-map-state]").boundingBox())!;
    const side = (await panel.boundingBox())!;
    // The map gives the panel its room: they do not overlap.
    expect(map.x + map.width).toBeLessThanOrEqual(side.x + 1);
  });

  test("a station rings under the mouse and while its details are open", async ({ page }) => {
    await open(page, "map-featuredetail--on-the-map");
    await ready(page);
    await steady(page);
    const view = page.locator("[data-map-state]");
    // The museum's details are open: it keeps its ring.
    await expect(view).toHaveAttribute("data-selected", /^poi:/);
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // Over the station in the middle: a ring and a pointer.
    await page.mouse.move(centre.x, centre.y);
    await expect(view).toHaveAttribute("data-hovered", /^station:/);
    await expect(canvas).toHaveCSS("cursor", "pointer");
    // Off it, and off the map: no ring, the map's own cursor.
    await page.mouse.move(box.x + 8, box.y + box.height - 8);
    await expect(view).not.toHaveAttribute("data-hovered", /./);
    await page.mouse.move(centre.x, centre.y);
    await expect(view).toHaveAttribute("data-hovered", /^station:/);
    await page.mouse.move(box.x + box.width / 2, box.y - 30);
    await expect(view).not.toHaveAttribute("data-hovered", /./);
    // A tap selects it: the ring moves to the station and stays.
    await page.mouse.click(centre.x, centre.y);
    await expect(view).toHaveAttribute("data-selected", /^station:/);
    await page.mouse.move(box.x + 8, box.y + box.height - 8);
    await expect(view).toHaveAttribute("data-selected", /^station:/);
    // Closed: nothing is ringed.
    await page.keyboard.press("Escape");
    await expect(view).not.toHaveAttribute("data-selected", /./);
  });

  test("a touch device has no hover ring", async ({ browser }, { project }) => {
    const context = await newGalleryContext(browser, project, {
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await open(page, "map-featuredetail--on-the-map", { look: "ios" }, PHONE);
    await ready(page);
    const canvas = page.locator("canvas").first();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    await expect(page.locator("[data-map-state]")).not.toHaveAttribute(
      "data-hovered",
      /./,
    );
    await context.close();
  });

  test("place icons stay at every zoom", async ({ page }) => {
    await open(page, "map-featuredetail--on-the-map");
    await ready(page);
    const view = page.locator("[data-map-state]");
    // Zoomed right out, the museums are still drawn.
    for (let i = 0; i < 8; i++) {
      await page.getByRole("button", { name: "Zoom out" }).click();
    }
    await expect.poll(async () => Number(await view.getAttribute("data-zoom")))
      .toBeLessThan(11);
    await ready(page);
    await expect(view).toHaveAttribute("data-settled", "true");
    await expect(view).toHaveAttribute("data-pois-drawn", /^[1-9]/);
    await expect(view).toHaveAttribute("data-stations-drawn", /^[1-9]/);
  });

  test("a phone opens the legend as a sheet", async ({ page }) => {
    await open(
      page,
      "map-mapview--default",
      { look: "android", theme: "dark" },
      PHONE,
    );
    await ready(page);
    await page.getByRole("button", { name: "Legend" }).click();
    await expect(page.getByRole("dialog", { name: "Legend" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Legend" })).toHaveCount(0);
    await expectAccessible(page);
  });

  test("a map without a basemap file still draws", async ({ page }) => {
    await open(page, "map-mapview--no-basemap");
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-map-state",
      "ready",
    );
  });

  test("loads thousands of stations and measures a frame rate", async ({ page }) => {
    await open(page, "map-mapview--large-game");
    await ready(page);
    await expect(page.getByText(/8,500 stations/)).toBeVisible();
    await page.getByRole("button", { name: "Measure the frame rate" }).click();
    await expect(page.getByTestId("frame-rate")).toContainText(
      "frames per second",
      { timeout: 30_000 },
    );
  });
});

// What is around a map, with MapLibre held back: the map stays in its loading
// state, and the summary, the legend, the layer list and the notices are the
// same as with a map. The map itself is covered above.
test.describe("Around the map", () => {
  test.beforeEach(async ({ page }) => {
    await holdMapLibre(page);
  });

  /** A press on the map, away from its buttons and cards. */
  async function pressMap(page: Page): Promise<void> {
    const box = (await page.locator("[data-map-state]").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }

  const pressed = (page: Page, name: string) =>
    expect(page.getByRole("button", { name, exact: true }));

  test("the legend button shows the legend's state however it closes", async ({ page }) => {
    await open(page, "map-mapview--default");
    const legend = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Legend" }),
    });
    for (const close of ["✕", "Escape", "outside"] as const) {
      await page.getByRole("button", { name: "Legend", exact: true }).click();
      await pressed(page, "Legend").toHaveAttribute("aria-pressed", "true");
      await expect(legend).toBeVisible();
      if (close === "✕") {
        await legend.getByRole("button", { name: "Close" }).click();
      } else if (close === "Escape") {
        await page.keyboard.press("Escape");
      } else {
        await pressMap(page);
      }
      await expect(legend, close).toHaveCount(0);
      await pressed(page, "Legend").toHaveAttribute("aria-pressed", "false");
    }
  });

  test("the layers button shows the list's state however it closes", async ({ page }) => {
    await open(page, "map-mapview--default");
    const list = page.getByRole("dialog", { name: "Layers" });
    for (const close of ["button", "Escape", "outside"] as const) {
      await page.getByRole("button", { name: "Layers", exact: true }).click();
      await expect(list).toBeVisible();
      await pressed(page, "Layers").toHaveAttribute("aria-pressed", "true");
      if (close === "button") {
        await page.getByRole("button", { name: "Layers", exact: true })
          .click();
      } else if (close === "Escape") {
        await page.keyboard.press("Escape");
      } else {
        await pressMap(page);
      }
      await expect(list, close).toHaveCount(0);
      await pressed(page, "Layers").toHaveAttribute("aria-pressed", "false");
    }
  });

  test("on a phone the layer sheet's ✕ shows on the button", async ({ page }) => {
    await open(page, "map-mapview--default", { look: "android" }, PHONE);
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Layers" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toHaveCount(0);
    await pressed(page, "Layers").toHaveAttribute("aria-pressed", "false");
  });

  test("opening one panel closes the other, and both buttons say so", async ({ page }) => {
    await open(page, "map-mapview--default");
    await page.getByRole("button", { name: "Legend", exact: true }).click();
    await pressed(page, "Legend").toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    await pressed(page, "Layers").toHaveAttribute("aria-pressed", "true");
    await pressed(page, "Legend").toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByRole("heading", { name: "Legend", exact: true }),
    ).toHaveCount(0);
    // The open list covers the legend button on the web: Escape first.
    await page.keyboard.press("Escape");
    await pressed(page, "Layers").toHaveAttribute("aria-pressed", "false");
  });

  test("the layer list fits a short desktop window and scrolls inside", async ({ page }) => {
    await open(page, "map-mapview--default", {}, [1280, 700]);
    await page.getByRole("button", { name: "Layers", exact: true }).click();
    const list = page.getByRole("dialog", { name: "Layers" });
    await expect(list).toBeVisible();
    await expect.poll(async () => {
      const box = (await list.boundingBox())!;
      return box.y + box.height;
    }).toBeLessThanOrEqual(700);
    const body = list.getByTestId("popover-body");
    expect(
      await body.evaluate((e) => e.scrollHeight > e.clientHeight),
    ).toBe(true);
    // The last layer can be reached.
    const last = list.getByRole("checkbox").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await last.check();
    await expect(last).toBeChecked();
  });

  test("a station's details close with ✕, Escape and a press outside", async ({ page }) => {
    for (const close of ["✕", "Escape", "outside"] as const) {
      await open(page, "map-featuredetail--on-the-map");
      const card = page.getByTestId("feature-detail");
      await expect(card).toContainText("Museum");
      if (close === "✕") {
        await page.getByRole("region").filter({ has: card })
          .getByRole("button", { name: "Close" }).click();
      } else if (close === "Escape") {
        await page.keyboard.press("Escape");
      } else {
        await page.getByRole("button", { name: "Map summary" }).click();
      }
      await expect(card, close).toHaveCount(0);
    }
  });

  test("a station's details name its kind, distance and lines", async ({ page }) => {
    await open(page, "map-featuredetail--station");
    const card = page.getByTestId("feature-detail");
    await expect(card).toContainText("Station");
    await expect(card).toContainText(/from you/);
    await expect(card.getByRole("heading", { name: "Lines that stop here" }))
      .toBeVisible();
    await open(page, "map-featuredetail--place");
    await expect(page.getByTestId("feature-detail")).toContainText("Museum");
    await expect(page.getByTestId("feature-detail")).toContainText(
      /from the centre of the hiding zone/,
    );
    await expectAccessible(page);
  });

  test("the hider's map has a hiding zone", async ({ page }) => {
    await open(page, "map-mapview--hider-view", { role: "hider" });
    const summary = await openSummary(page);
    await expect(summary).toContainText("Your hiding zone, radius");
  });

  test("moving the clock ages the players", async ({ page }) => {
    await open(page, "map-mapview--player-ages");
    const summary = await openSummary(page);
    await expect.poll(plain(summary)).toContain(
      "Ana, seeker, location is live",
    );
    await page.getByRole("button", {
      name: "Move the clock on by half a minute",
    })
      .click();
    await page.getByRole("button", {
      name: "Move the clock on by half a minute",
    })
      .click();
    // 8 s + 60 s: no longer live.
    await expect.poll(plain(summary)).toContain(
      "Ana, seeker, location is 1 minute old",
    );
    await page.getByRole("button", { name: "Back to the fixes as taken" })
      .click();
    await expect.poll(plain(summary)).toContain(
      "Ana, seeker, location is live",
    );
  });

  test("without a connection or a pack it says so", async ({ page }) => {
    await open(page, "map-mapview--offline-no-pack");
    await expect(page.getByRole("status").filter({ hasText: "Offline" }))
      .toContainText("Only map tiles you have seen before show.");
  });

  test("without a fix the location button is disabled and says why", async ({ page }) => {
    await open(page, "map-mapcontrols--no-fix");
    const locate = page.getByRole("button", { name: "Follow my location" });
    await expect(locate).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText("Your location is not available yet."))
      .toBeAttached();
  });

  test("the compass shows on a phone only when the map is turned", async ({ page }) => {
    await open(page, "map-mapcontrols--default", { look: "android" }, PHONE);
    await expect(page.getByRole("button", { name: "Point north" })).toHaveCount(
      0,
    );
    await open(page, "map-mapcontrols--rotated", { look: "android" }, PHONE);
    await expect(page.getByRole("button", { name: "Point north" }))
      .toBeVisible();
  });

  test("a group's button switches all of its layers", async ({ page }) => {
    await open(page, "map-layertoggle--list");
    const places = page.getByRole("region", { name: "Places" });
    await places.getByRole("button", { name: "Show all" }).click();
    for (const box of await places.getByRole("checkbox").all()) {
      await expect(box).toBeChecked();
    }
    await expect(places.getByRole("button", { name: "Hide all" }))
      .toBeVisible();
  });

  test("the list names how many each layer has, and offers only layers the map has", async ({ page }) => {
    await open(page, "map-layertoggle--list");
    await expect(page.getByText("83 on this map")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /Aquariums/ })).toHaveCount(
      0,
    );
    // A seeker has no layer for the hider's own zone.
    await expect(page.getByRole("checkbox", { name: /Your hiding zone/ }))
      .toHaveCount(0);
    await open(page, "map-layertoggle--hider-view");
    await expect(page.getByRole("checkbox", { name: /Your hiding zone/ }))
      .toBeVisible();
  });

  test("the legend lists only what is on the map, each with words", async ({ page }) => {
    await open(page, "map-maplegend--expanded");
    const legend = page.getByRole("region", { name: "Legend" }).first();
    for (
      const text of [
        "Station",
        "You, with a ring",
        "Seeker, a disc",
        "Museums",
        "Parks",
      ]
    ) {
      await expect(legend).toContainText(text);
    }
    await expect(legend).not.toContainText("Hider, a rounded square");
    await expect(legend).not.toContainText("Your hiding zone");
    await open(page, "map-maplegend--hider-view");
    await expect(page.getByRole("region", { name: "Legend" }).first())
      .toContainText("Your hiding zone");
  });
});
