import {
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { axeViolations, injectAxe } from "./axe.ts";
import { holdMapLibre, newGalleryContext, openStory } from "./stories.ts";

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

const DESKTOP = [1280, 900] as const;
const PHONE = [390, 844] as const;
/** What a map may take to start and to load its tiles, each. */
const MAP_WAIT = 30_000;

const NO_WEBGL2 = "headless Firefox in CI has no WebGL2";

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

// Messages isolate their parameters for bidirectional text, so a name has
// invisible marks around it. This reads text without them.
const plain = (locator: Locator) => async (): Promise<string> =>
  (await locator.innerText()).replace(/[⁦-⁩]/g, "");

/** Waits until the map has its style, its data and its tiles. */
async function ready(page: Page): Promise<void> {
  await page.waitForSelector('[data-map-state="ready"]', {
    timeout: MAP_WAIT,
  });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("[data-map-state]")].every((e) =>
        e.getAttribute("data-tiles") === "idle"
      ),
    undefined,
    { timeout: MAP_WAIT },
  );
}

/** Opens the summary under the map, unless it is open already. */
async function openSummary(page: Page): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "Map summary" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  return page.getByRole("region", { name: "Map summary" });
}

/** Axe over the page, with the map up: its canvas is in the DOM now. */
async function expectAccessible(page: Page): Promise<void> {
  await injectAxe(page);
  expect(await axeViolations(page)).toEqual([]);
}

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
    await page.getByRole("button", { name: "Layers" }).click();
    await page.getByRole("checkbox", { name: /Museums/ }).check();
    await expect(page.getByRole("checkbox", { name: /Museums/ })).toBeChecked();
    // Escape closes the popover and keeps the choice.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("checkbox", { name: /Museums/ })).toHaveCount(
      0,
    );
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
