import { expect, type Page, test } from "@playwright/test";
import { NO_WEBGL2, open, ready } from "./map-helpers.ts";

// Interaction tests for the location simulator (a test tool for local and
// staging builds): the keys that arm it, the click that sets a position, and
// the ways out. The first stories use a plain pad where the map would be, so
// the keys and the chip run in every browser; the last one clicks the real
// map, where WebGL runs.

const ARMED = "Click the map to set your location · Esc to cancel";
const ON = "Simulating your location";

const readout = (page: Page) => page.getByTestId("simulated-at");
const chip = (page: Page) => page.getByTestId("location-simulator");

/** A click on the middle of the pad, or of the map. */
async function clickMiddle(page: Page, testId: string): Promise<void> {
  const box = (await page.getByTestId(testId).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe("The location simulator on a pad", () => {
  test.beforeEach(async ({ page }) => {
    await open(page, "map-locationsimulator--default");
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });

  test("Alt+L arms it, a click sets the position and the chip says so", async ({ page }) => {
    await expect(chip(page)).not.toContainText(ARMED);
    await expect(readout(page)).toHaveAttribute("data-at", "none");

    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).toContainText(ARMED);
    await expect(readout(page)).toHaveAttribute("data-mode", "armed");

    await clickMiddle(page, "pad");
    await expect(readout(page)).toHaveAttribute("data-mode", "on");
    await expect(readout(page)).toHaveAttribute("data-at", /^43\.\d+, 7\.\d+$/);
    await expect(chip(page)).toContainText(ON);
    await expect(chip(page)).not.toContainText(ARMED);
  });

  test("a click that is not armed does nothing", async ({ page }) => {
    await clickMiddle(page, "pad");
    await expect(readout(page)).toHaveAttribute("data-at", "none");
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });

  test("Esc cancels, and the position stays as it was", async ({ page }) => {
    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).toContainText(ARMED);
    await page.keyboard.press("Escape");
    await expect(chip(page)).not.toContainText(ARMED);
    await expect(readout(page)).toHaveAttribute("data-at", "none");
    // The click after a cancel is not taken.
    await clickMiddle(page, "pad");
    await expect(readout(page)).toHaveAttribute("data-at", "none");

    await page.keyboard.press("Alt+KeyL");
    await clickMiddle(page, "pad");
    const placed = await readout(page).getAttribute("data-at");
    await page.keyboard.press("Alt+KeyL");
    await expect(readout(page)).toHaveAttribute("data-mode", "armed");
    await page.keyboard.press("Escape");
    await expect(readout(page)).toHaveAttribute("data-mode", "on");
    await expect(readout(page)).toHaveAttribute("data-at", placed!);
  });

  test("the shortcut again cancels, and Cancel does too", async ({ page }) => {
    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).toContainText(ARMED);
    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).not.toContainText(ARMED);
    await expect(readout(page)).toHaveAttribute("data-mode", "off");

    await page.keyboard.press("Alt+KeyL");
    await chip(page).getByRole("button", { name: "Cancel" }).click();
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });

  test("Shift+Alt+L and the chip's button go back to the real position", async ({ page }) => {
    await page.keyboard.press("Alt+KeyL");
    await clickMiddle(page, "pad");
    await expect(chip(page)).toContainText(ON);

    await page.keyboard.press("Shift+Alt+KeyL");
    await expect(readout(page)).toHaveAttribute("data-at", "none");
    await expect(chip(page)).not.toContainText(ON);

    await page.keyboard.press("Alt+KeyL");
    await clickMiddle(page, "pad");
    await chip(page).getByRole("button", { name: "Stop simulating" }).click();
    await expect(readout(page)).toHaveAttribute("data-at", "none");
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });

  test("a new click moves the position", async ({ page }) => {
    await page.keyboard.press("Alt+KeyL");
    await clickMiddle(page, "pad");
    const first = await readout(page).getAttribute("data-at");
    await page.keyboard.press("Alt+KeyL");
    const box = (await page.getByTestId("pad").boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 20);
    await expect(readout(page)).not.toHaveAttribute("data-at", first!);
    await expect(readout(page)).toHaveAttribute("data-mode", "on");
  });

  test("the keys leave a text field alone", async ({ page }) => {
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.id = "field";
      document.body.append(input);
    });
    await page.locator("#field").focus();
    await page.keyboard.press("Alt+KeyL");
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });
});

test.describe("The location simulator on the phone looks", () => {
  test("a phone has no Esc to name, and the chip has buttons", async ({ page }) => {
    await open(page, "map-locationsimulator--default", { look: "ios" });
    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).toContainText("Tap the map to set your location");
    await expect(chip(page)).not.toContainText("Esc");
    await chip(page).getByRole("button", { name: "Cancel" }).click();
    await expect(readout(page)).toHaveAttribute("data-mode", "off");
  });
});

test.describe("The location simulator, started on", () => {
  test("a position kept for the session shows the chip", async ({ page }) => {
    await open(page, "map-locationsimulator--simulating");
    await expect(chip(page)).toContainText(ON);
    await expect(readout(page)).toHaveAttribute("data-mode", "on");
  });
});

test.describe("The location simulator on the real map", () => {
  test.describe.configure({ timeout: 60_000 });
  test.skip(({ browserName }) => browserName === "firefox", NO_WEBGL2);

  test("a click on the map sets the position there", async ({ page }) => {
    await open(page, "map-locationsimulator--on-the-map");
    await ready(page);
    await expect(readout(page)).toHaveAttribute("data-at", "none");

    await page.keyboard.press("Alt+KeyL");
    await expect(chip(page)).toContainText(ARMED);
    await clickMiddle(page, "simulator-frame");
    // Monaco.
    await expect(readout(page)).toHaveAttribute(
      "data-at",
      /^43\.7\d+, 7\.4\d+$/,
    );
    await expect(chip(page)).toContainText(ON);
  });
});
