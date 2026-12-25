import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the foundations (04 §6.3 "Interaction tests"). They
// press, type and read the page of the static build. Every test opens one
// frame (`look: web`), so a control exists once.

const PHONE = [800, 900] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: PHONE },
  );
}

const count = (page: Page) => page.getByTestId("count");

test.describe("Focus ring policy", () => {
  // Whether the element draws an outline a person can see.
  const ringShown = (el: Element) => {
    const style = getComputedStyle(el);
    return style.outlineStyle !== "none" &&
      style.outlineColor !== "rgba(0, 0, 0, 0)";
  };

  test("a click shows no ring and the first key press brings it back", async ({ page }) => {
    await open(page, "foundations-pressable--default");
    const button = page.getByRole("button", { name: "Ask a question" });
    await button.click();
    await expect(button).toBeFocused();
    expect(await button.evaluate(ringShown)).toBe(false);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(button).toBeFocused();
    expect(await button.evaluate(ringShown)).toBe(true);
  });

  test("a heading the app focuses shows no ring, even after a key press", async ({ page }) => {
    await open(page, "flow-fullscreentakeover--paused");
    await page.keyboard.press("Tab");
    const title = page.locator(".title[data-initial-focus]");
    const outline = await title.evaluate((el) =>
      getComputedStyle(el).outlineStyle
    );
    expect(outline).toBe("none");
  });

  test("a text field that was clicked shows no ring", async ({ page }) => {
    await open(page, "primitives-textfield--matrix");
    const field = page.getByRole("textbox").first();
    await field.click();
    await expect(field).toBeFocused();
    expect(await field.evaluate(ringShown)).toBe(false);
  });
});

test.describe("Pressable", () => {
  test("a click and the keyboard press it", async ({ page }) => {
    await open(page, "foundations-pressable--default");
    const button = page.getByRole("button", { name: "Ask a question" });
    await expect(count(page)).toHaveText("Waiting for 0 players");
    await button.click();
    await expect(count(page)).toHaveText("Waiting for 1 player");
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(count(page)).toHaveText("Waiting for 2 players");
    await page.keyboard.press("Space");
    await expect(count(page)).toHaveText("Waiting for 3 players");
  });

  test("focus shows a ring that is not clipped", async ({ page }) => {
    await open(page, "foundations-pressable--default");
    const button = page.getByRole("button", { name: "Ask a question" });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    const outline = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(outline).toEqual({ width: "3px", style: "solid" });
  });

  test("states: disabled, disabled with a reason, busy, pressed", async ({ page }) => {
    await open(page, "foundations-pressable--states");
    const buttons = page.getByRole("button");
    await expect(buttons).toHaveCount(5);

    // Pressed is a toggle.
    await expect(buttons.nth(1)).toHaveAttribute("aria-pressed", "true");

    // Busy says so, and a press does nothing.
    await expect(buttons.nth(2)).toHaveAttribute("aria-busy", "true");
    await expect(buttons.nth(2)).toContainText("Loading");
    await buttons.nth(2).click();

    // Disabled is disabled.
    await expect(buttons.nth(3)).toBeDisabled();
    await buttons.nth(3).click({ force: true });

    // A disabled control with a reason stays focusable and gives the reason.
    const withReason = buttons.nth(4);
    // Playwright counts aria-disabled as disabled, so read the property.
    expect(
      await withReason.evaluate((el) => (el as HTMLButtonElement).disabled),
    )
      .toBe(false);
    await expect(withReason).toHaveAttribute("aria-disabled", "true");
    await withReason.focus();
    await expect(withReason).toBeFocused();
    const describedBy = await withReason.getAttribute("aria-describedby");
    expect(describedBy).not.toBeNull();
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(
      "A question is still waiting for an answer.",
    );
    // Playwright waits for aria-disabled controls to be enabled: force it.
    await withReason.click({ force: true });

    // None of the presses went through.
    for (const text of await page.getByTestId("count").allTextContents()) {
      expect(text).toBe("Waiting for 0 players");
    }
  });

  test("an icon-only control has a name and a 48 px target", async ({ page }) => {
    await open(page, "foundations-pressable--icon-only");
    const radar = page.getByRole("button", { name: "Radar question" });
    const box = await radar.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(48);
    expect(box!.height).toBeGreaterThanOrEqual(48);
  });

  test("glove density enlarges the target", async ({ page }) => {
    await open(page, "foundations-pressable--icon-only", { density: "glove" });
    const box = await page.getByRole("button", { name: "Radar question" })
      .boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(64);
    expect(box!.height).toBeGreaterThanOrEqual(64);
  });
});

test.describe("Announcer", () => {
  test("a threshold message is posted once", async ({ page }) => {
    await open(page, "accessibility-announcer--default");
    const polite = page.getByRole("status");
    const ask = page.getByRole("button", { name: "Ask a question" });
    await expect(polite).toHaveText("");
    await ask.click();
    await expect(polite).toHaveText("Answer deadline in 2 minutes.");
    await ask.click();
    await expect(polite.locator("span")).toHaveCount(1);
  });

  test("the same message posted twice is two nodes", async ({ page }) => {
    await open(page, "accessibility-announcer--default");
    const alert = page.getByRole("alert");
    const share = page.getByRole("button", { name: "Share the invite" });
    await share.click();
    await share.click();
    await expect(alert.locator("span")).toHaveCount(2);
    await expect(alert.locator("span").first()).toHaveText(
      "The answer is overdue.",
    );
  });

  test("the live regions are hidden from view and present to readers", async ({ page }) => {
    await open(page, "accessibility-announcer--default");
    const polite = page.getByRole("status");
    expect(await polite.getAttribute("aria-live")).toBe("polite");
    const box = await polite.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(1);
  });
});

test.describe("Game context", () => {
  test("units and time zone follow the game, per provider", async ({ page }) => {
    await open(page, "providers-gamecontextprovider--units-and-time-zones");
    const cards = page.locator("[data-frame-screen] > div > div");
    await expect(cards).toHaveCount(4);
    // A rules value takes the member for the unit system: no conversion.
    await expect(cards.nth(0)).toContainText("Radar within 500 m.");
    await expect(cards.nth(1)).toContainText("Radar within ¼ mi.");
    // A computed distance is converted.
    await expect(cards.nth(0)).toContainText("Seekers are 3.2 km away.");
    await expect(cards.nth(1)).toContainText("Seekers are 2 mi away.");
    // 07:00 UTC on the room's wall clock.
    await expect(cards.nth(0)).toContainText("9:00 AM");
    await expect(cards.nth(1)).toContainText("12:00 AM");
    await expect(cards.nth(2)).toContainText("4:00 PM");
  });

  test("the toolbar's game settings reach the formatters", async ({ page }) => {
    await open(page, "foundations-formatters--default", {
      units: "imperial",
      timeZone: "tokyo",
    });
    const body = page.locator("[data-frame-screen]");
    await expect(body).toContainText("2 mi");
    await expect(body).toContainText("¼ mi");
    await expect(body).toContainText("4:00 PM");
  });

  test("outside a game the locale picks the units", async ({ page }) => {
    await open(page, "foundations-formatters--default", { units: "none" });
    // en: imperial for the US region the locale resolves to.
    await expect(page.locator("[data-frame-screen]")).toContainText("mi");
  });
});

test.describe("Locale", () => {
  test("German formats numbers its own way", async ({ page }) => {
    await open(page, "foundations-formatters--default", { locale: "de" });
    await expect(page.locator("[data-frame-screen]")).toContainText("3,2 km");
    await expect(page.locator("[data-frame-screen]")).toContainText(
      "1.234.567",
    );
  });

  test("the accented pseudo-locale wraps catalog text", async ({ page }) => {
    await open(page, "foundations-text--markup", { locale: "en-XA" });
    const text = await page.locator("[data-frame-screen] p").innerText();
    expect(text.startsWith("⟦")).toBe(true);
    expect(text.endsWith("⟧")).toBe(true);
  });

  test("the mirrored pseudo-locale is right to left", async ({ page }) => {
    await open(page, "foundations-text--markup", { locale: "ar-XB" });
    await expect(page.locator(".wp-root").first()).toHaveAttribute(
      "dir",
      "rtl",
    );
  });

  test("a key that is in no catalog shows as {key}", async ({ page }) => {
    await open(page, "providers-uimessagesprovider--default");
    await expect(page.locator("[data-frame-screen]")).toContainText(
      "{fixture.text.missing}",
    );
    await expect(page.locator("[data-frame-screen]")).toContainText("Loading");
  });
});

test.describe("Text and Heading", () => {
  test("headings are real headings, one element per level", async ({ page }) => {
    await open(page, "foundations-heading--levels");
    for (const level of [1, 2, 3, 4]) {
      await expect(page.getByRole("heading", { level })).toHaveCount(1);
    }
  });

  test("markup renders bold and italic", async ({ page }) => {
    await open(page, "foundations-text--markup");
    await expect(page.locator("p strong")).toHaveText("cannot");
    await expect(page.locator("p em")).toHaveText("active");
  });

  test("user text and numbers choose their direction", async ({ page }) => {
    await open(page, "foundations-text--user-text", { locale: "ar" });
    await expect(page.locator('[dir="auto"]').first()).toBeVisible();
    await open(page, "foundations-text--numeric", { locale: "ar" });
    await expect(page.locator('[dir="ltr"].numeric').first()).toBeVisible();
  });

  test("an icon with a label is an image with a name, one without is hidden", async ({ page }) => {
    await open(page, "foundations-icon--labelled");
    await expect(page.getByRole("img", { name: "Radar question" }))
      .toBeVisible();
    await open(page, "foundations-icon--matrix");
    await expect(page.getByRole("img")).toHaveCount(0);
  });
});

test("the fixture map generates in the browser", async ({ page }) => {
  await open(page, "gallery-fixture-map--small-map");
  await expect(page.locator("[data-frame-screen]")).toContainText("80");
  await expect(page.locator("[data-frame-screen]")).toContainText(
    "Europe/Zurich",
  );
});
