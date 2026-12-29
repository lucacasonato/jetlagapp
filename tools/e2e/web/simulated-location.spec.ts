// The location simulator (a test tool of local and staging builds, which the
// e2e web build is) on the in-game map: Alt/Option+L arms it, a click on the
// map says where the player is, and the dot goes there. Shift+Alt/Option+L
// goes back to the real position. Copy is draft, so the checks use test ids
// and data attributes, with the chip's words only where they are the point.
//
// Headless Firefox has no WebGL2, so the click on the drawn map is only run on
// the other browsers; the keys and the Game tab's entry run on all three.
import { expect, type Page, test } from "@playwright/test";
import { closeContexts, playUntilSeeking } from "../src/game-setup.ts";

test.afterEach(closeContexts);

const chip = (page: Page) => page.getByTestId("location-simulator");

/**
 * Draws the map. Where WebGL runs on the CPU (Chromium's SwiftShader in CI)
 * the map waits to be asked for.
 */
async function drawMap(page: Page): Promise<void> {
  await expect(page.getByTestId("game-map")).toHaveAttribute(
    "data-state",
    "ready",
    { timeout: 30_000 },
  );
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
  await expect(page.getByTestId("game-map").locator("[data-map-state]"))
    .toHaveAttribute("data-map-state", "ready", { timeout: 30_000 });
}

/** The Map tab: games open on the Game tab, where the run is. */
async function showMap(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^map$/i })
    .click();
  await expect(page.getByTestId("game-map")).toBeVisible();
}

/** A click at a share of the drawn map, clear of its buttons and the chip. */
async function clickMap(page: Page, x: number, y: number): Promise<void> {
  const box = (await page.getByTestId("game-map").locator("canvas").first()
    .boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

const OWN_AT = /^\d+\.\d{5},\d+\.\d{5}$/;

test.describe("the location simulator", () => {
  test("the Game tab arms it, the shortcut and Esc cancel it", async ({ browser }) => {
    // Games open on the Game tab. A phone has no keys: its Testing section
    // arms the click, and the Map tab is where the click goes.
    const { seeker } = await playUntilSeeking(browser);
    const entry = seeker.getByTestId("map-simulation");
    await expect(entry).toHaveAttribute("data-mode", "off");
    await entry.getByRole("button", { name: /simulate location/i }).click();
    const map = seeker.getByTestId("game-map");
    await expect(map).toBeVisible();
    await expect(chip(seeker)).toContainText(/click the map/i);

    // The keys: Esc and the shortcut again cancel, the shortcut arms.
    await seeker.keyboard.press("Escape");
    await expect(chip(seeker)).not.toContainText(/click the map/i);
    await seeker.keyboard.press("Alt+KeyL");
    await expect(chip(seeker)).toContainText(
      /click the map to set your location · esc to cancel/i,
    );
    await seeker.keyboard.press("Alt+KeyL");
    await expect(chip(seeker)).not.toContainText(/click the map/i);
    await expect(map).toHaveAttribute("data-state", "ready", {
      timeout: 30_000,
    });
  });

  test("a click sets the position, the dot moves, a reload keeps it, and stopping ends it", async ({ browser, browserName }) => {
    test.skip(browserName === "firefox", "headless Firefox has no WebGL2");
    // No geolocation on this device: the position is the made-up one.
    const { seeker } = await playUntilSeeking(browser);
    await showMap(seeker);
    const map = seeker.getByTestId("game-map");
    await drawMap(seeker);
    await expect(map).not.toHaveAttribute("data-own-at", OWN_AT);

    await seeker.keyboard.press("Alt+KeyL");
    await clickMap(seeker, 0.4, 0.6);
    await expect(chip(seeker)).toContainText(/simulating your location/i);
    await expect(map).toHaveAttribute("data-players", /self:seeker/);
    await expect(map).toHaveAttribute("data-own-at", OWN_AT);
    const first = await map.getAttribute("data-own-at");

    // A second click is somewhere else, and the dot follows it.
    await seeker.keyboard.press("Alt+KeyL");
    await clickMap(seeker, 0.6, 0.45);
    await expect(map).not.toHaveAttribute("data-own-at", first!);
    await expect(map).toHaveAttribute("data-own-at", OWN_AT);
    const second = await map.getAttribute("data-own-at");

    // The tab keeps it through a reload.
    await seeker.reload();
    await drawMap(seeker);
    await expect(chip(seeker)).toContainText(/simulating your location/i);
    await expect(map).toHaveAttribute("data-own-at", second!);

    // Back to the real position, which this device does not have.
    await seeker.keyboard.press("Shift+Alt+KeyL");
    await expect(chip(seeker)).not.toContainText(/simulating/i);
    await seeker.reload();
    await drawMap(seeker);
    await expect(chip(seeker)).not.toContainText(/simulating/i);
    await expect(map).not.toHaveAttribute("data-own-at", OWN_AT);
  });
});
