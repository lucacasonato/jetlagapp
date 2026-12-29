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
    await rest.getByRole("button", { name: "Start game day" }).click();
    await expect(rest.getByText("Start the day now?")).toBeVisible();
  });
});
