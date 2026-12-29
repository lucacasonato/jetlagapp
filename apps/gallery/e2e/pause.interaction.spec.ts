import { expect, type Page, test } from "@playwright/test";
import type { GalleryGlobals } from "../src/globals.ts";
import { openStory } from "./stories.ts";

// Interaction tests for the pause control and the day start (SCR-14): the
// sheet that pauses the game, the notice for a pause that did not arrive, the
// takeover when a day starts, and a rest with no day after it. Every story is a
// pretend server: nothing waits on a real timer.

const DESKTOP = [800, 900] as const;

async function open(
  page: Page,
  id: string,
  globals: Partial<GalleryGlobals> = {},
): Promise<void> {
  await openStory(
    page,
    { id, title: id, name: id },
    { name: id, globals: { look: "web", ...globals }, viewport: DESKTOP },
  );
}

test.describe("PauseControl", () => {
  test("the sheet asks for a reason and a note, and sends them", async ({ page }) => {
    await open(page, "pause-pausecontrol--idle");
    await page.getByRole("button", { name: "Pause game" }).click();
    const sheet = page.getByRole("dialog", { name: "Pause the game" });
    await expect(sheet).toBeVisible();
    // Safety first: it is the choice when the sheet opens.
    await expect(sheet.getByRole("radio")).toHaveCount(4);
    await expect(sheet.getByRole("radio", { name: "Safety" })).toBeChecked();
    await sheet.getByRole("radio", { name: "Technical problem" }).check();
    await sheet.getByLabel("Note, optional").fill("  phone died  ");
    await sheet.getByRole("button", { name: "Pause now" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("pause-result")).toContainText(
      "technical|phone died|1",
    );
  });

  test("a note is optional, and cancel sends nothing", async ({ page }) => {
    await open(page, "pause-pausecontrol--idle");
    await page.getByRole("button", { name: "Pause game" }).click();
    const sheet = page.getByRole("dialog", { name: "Pause the game" });
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("pause-result")).toContainText("none|0");
    await page.getByRole("button", { name: "Pause game" }).click();
    await page.getByRole("dialog", { name: "Pause the game" }).getByRole(
      "button",
      { name: "Pause now" },
    ).click();
    await expect(page.getByTestId("pause-result")).toContainText("safety||1");
  });

  test("a pause that was not received says the game is still running", async ({ page }) => {
    await open(page, "pause-pausecontrol--not-delivered");
    const control = page.getByTestId("pause-control");
    await expect(control).toHaveAttribute("data-status", "idle");
    await control.getByRole("button", { name: "Pause game" }).click();
    await page.getByRole("dialog", { name: "Pause the game" }).getByRole(
      "button",
      { name: "Pause now" },
    ).click();
    await expect(control).toHaveAttribute("data-status", "notDelivered");
    const notice = control.getByRole("alert");
    await expect(notice).toContainText("Pause not delivered");
    await expect(notice).toContainText("The game is still running.");
    // The button gives way to the notice, which can try again.
    await expect(control.getByRole("button", { name: "Pause game" }))
      .toHaveCount(0);
    await control.getByRole("button", { name: "Try again now" }).click();
    await expect(page.getByTestId("pause-result")).toContainText("|2");
  });

  test("a refused pause is said, and the button stays", async ({ page }) => {
    await open(page, "pause-pausecontrol--refused");
    await expect(page.getByText("The pause was refused.", { exact: false }))
      .toBeVisible();
    await expect(page.getByRole("button", { name: "Pause game" }))
      .toBeVisible();
  });
});

test.describe("PauseOverlay over the navigation", () => {
  test("the tab bar is hidden while the pause is open and back when it is put away", async ({ page }) => {
    await open(page, "pause-pauseoverlay--over-tab-bar");
    const pause = page.getByRole("dialog", { name: "Game paused" });
    await expect(pause).toBeVisible();
    const bar = page.locator("nav.bar");
    await expect(bar).toBeHidden();
    await pause.getByRole("button", { name: "Open chat" }).click();
    await expect(pause).toHaveCount(0);
    await expect(bar).toBeVisible();
    await expect(bar.getByRole("button", { name: /^Map/ })).toBeVisible();
  });

  test("the sidebar is hidden while the pause is open and back when it is put away", async ({ page }) => {
    await open(page, "pause-pauseoverlay--over-sidebar");
    const pause = page.getByRole("dialog", { name: "Game paused" });
    await expect(pause).toBeVisible();
    const side = page.locator("nav.side");
    await expect(side).toBeHidden();
    await pause.getByRole("button", { name: "Open chat" }).click();
    await expect(pause).toHaveCount(0);
    await expect(side).toBeVisible();
  });
});

test.describe("PauseOverlay over what is open", () => {
  for (const layer of ["menu", "popover", "sheet"] as const) {
    test(`a pause that starts while a ${layer} is open closes it and sits above it`, async ({ page }) => {
      await open(page, `pause-pauseoverlay--over-${layer}`);
      await expect(page.locator("[data-wp-layer]")).toHaveCount(1);
      await expect(page.locator("[data-tier=takeover]")).toHaveCount(0);

      // The server's word arrives. A script click: a real press would close
      // the layer on its own, as a press outside it.
      await page.getByTestId("pause-arrives").getByRole("button").evaluate(
        (button) => (button as HTMLButtonElement).click(),
      );

      const pause = page.getByRole("dialog", { name: "Game paused" });
      await expect(pause).toBeVisible();
      // Only the pause is left, and it is the topmost thing on the screen.
      await expect(page.locator("[data-wp-layer]")).toHaveCount(1);
      await expect(page.locator("[data-wp-layer][data-tier=takeover]"))
        .toHaveCount(1);
      const topmost = await pause.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return hit !== null && element.contains(hit);
      });
      expect(topmost).toBe(true);
    });
  }
});

test.describe("DayStartTakeover", () => {
  test("says which day started, and Play closes it", async ({ page }) => {
    await open(page, "pause-daystarttakeover--open");
    const takeover = page.getByRole("dialog", { name: "Day 2 has started" });
    await expect(takeover).toBeVisible();
    await expect(takeover.getByText("The clocks are running.")).toBeVisible();
    await takeover.getByRole("button", { name: "Play" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

test.describe("RestPeriodScreen without a next day", () => {
  test("says nothing is scheduled, and the host can still start it", async ({ page }) => {
    await open(page, "pause-restperiodscreen--no-next-day");
    const rest = page.getByRole("dialog", { name: "Day 1 is over" });
    await expect(
      rest.getByText("No next game day is scheduled. The host starts it."),
    ).toBeVisible();
    await expect(rest.getByRole("timer", { name: /Starts in/ })).toHaveCount(0);
    await expect(rest.getByText("Start the day now?")).toBeVisible();
    await expect(rest.getByRole("button", { name: "Start game day" }))
      .toBeVisible();
  });
});
