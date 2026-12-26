import { expect, type Locator, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the map components (DS-10a). They run the real
// MapLibre surface on the Monaco fixture map: the layers a map has, the
// legend and layer list, the controls per look, the player ages and what a
// seeker never gets. WebGL runs in software here, so nothing asserts speed.

// WebGL runs in software here and one map takes a core, so the tests of this
// file run one after the other and get time.
test.describe.configure({ mode: "serial", timeout: 120_000 });

const DESKTOP = [1280, 900] as const;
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

// Messages isolate their parameters for bidirectional text, so a name has
// invisible marks around it. This reads text without them.
const plain = (locator: Locator) => async (): Promise<string> =>
  (await locator.innerText()).replace(/[\u2066-\u2069]/g, "");

/** Waits until the map has its style, its data and its tiles. */
async function ready(page: Page): Promise<void> {
  await page.waitForSelector('[data-map-state="ready"]', { timeout: 90_000 });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("[data-map-state]")].every((e) =>
        e.getAttribute("data-tiles") === "idle"
      ),
    undefined,
    { timeout: 90_000 },
  );
}

test.describe("MapView", () => {
  // MapLibre needs WebGL2, which the headless Firefox of the CI image lacks.
  test.skip(
    ({ browserName }) => browserName === "firefox",
    "headless Firefox in CI has no WebGL2",
  );

  test("draws the Monaco map with the basemap and names the canvas", async ({ page }) => {
    const warnings: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") warnings.push(m.text());
    });
    await open(page, "map-mapview--default");
    await ready(page);
    const view = page.locator("[data-map-state]");
    await expect(view).toHaveAttribute("data-map-state", "ready");
    await expect(view).toHaveAttribute("data-theme-drawn", "light");
    // The canvas is a named region the keyboard can reach, and points at the summary.
    const canvas = view.locator("canvas");
    await expect(canvas).toHaveAttribute("aria-label", "Game map");
    await expect(canvas).toHaveAttribute("tabindex", "0");
    await expect(canvas).toHaveAttribute("aria-describedby", /.+/);
    // Every image a layer names was drawn.
    expect(warnings.filter((w) => /image|style/i.test(w))).toEqual([]);
  });

  test("follows the theme", async ({ page }) => {
    await open(page, "map-mapview--default", { theme: "dark" });
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-theme-drawn",
      "dark",
    );
  });

  test("the summary says what the map shows, player by player", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
    await page.getByRole("button", { name: "Map summary" }).click();
    const summary = page.getByRole("region", { name: "Map summary" });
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

  test("a seeker's map has no hiding zone, the hider's has", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
    await page.getByRole("button", { name: "Map summary" }).click();
    const summary = page.getByRole("region", { name: "Map summary" });
    await expect(summary).toContainText("Revealed zone, radius");
    await expect(summary).not.toContainText("Your hiding zone");
    await expect(summary).not.toContainText("Possible hiding zone");

    await open(page, "map-mapview--hider-view", { role: "hider" });
    await ready(page);
    await page.getByRole("button", { name: "Map summary" }).click();
    await expect(page.getByRole("region", { name: "Map summary" }))
      .toContainText(
        "Your hiding zone, radius",
      );
  });

  test("moving the clock ages the players", async ({ page }) => {
    await open(page, "map-mapview--player-ages");
    await ready(page);
    await page.getByRole("button", { name: "Map summary" }).click();
    const summary = page.getByRole("region", { name: "Map summary" });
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
    await ready(page);
    await expect(page.getByRole("status").filter({ hasText: "Offline" }))
      .toContainText("Only map tiles you have seen before show.");
  });

  test("a map without a basemap file still draws", async ({ page }) => {
    await open(page, "map-mapview--no-basemap");
    await ready(page);
    await expect(page.locator("[data-map-state]")).toHaveAttribute(
      "data-map-state",
      "ready",
    );
  });
});

test.describe("MapControls", () => {
  test("the web look has zoom buttons and they move the map", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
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
  });

  test("the location button follows, and a drag of the map ends it", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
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
});

test.describe("LayerToggle and MapLegend", () => {
  test("the layer list switches layers and the legend follows", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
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

  test("a phone opens the legend as a sheet", async ({ page }) => {
    await open(page, "map-mapview--default", { look: "android" }, PHONE);
    await ready(page);
    await page.getByRole("button", { name: "Legend" }).click();
    await expect(page.getByRole("dialog", { name: "Legend" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Legend" })).toHaveCount(0);
  });
});

test.describe("MapAttribution", () => {
  test("the OpenStreetMap credit is always on the map, the rest one press away", async ({ page }) => {
    await open(page, "map-mapview--default");
    await ready(page);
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

test.describe("Large game", () => {
  test("loads thousands of stations and measures a frame rate", async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, "map-mapview--large-game");
    await ready(page);
    await expect(page.getByText(/8,500 stations/)).toBeVisible();
    await page.getByRole("button", { name: "Measure the frame rate" }).click();
    await expect(page.getByTestId("frame-rate")).toContainText(
      "frames per second",
      {
        timeout: 60_000,
      },
    );
  });
});
