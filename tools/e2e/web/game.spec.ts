// The game shell, roles and the hiding period (SCR-07a, 03 §1.1, §5.2) against
// the local stack on the sim clock. Two browser contexts, a hider and a seeker,
// play a game of the Monaco fixture map that bots started. Copy is draft, so
// the checks use roles, landmarks and test ids, not wording.
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  chooseStation,
  seedGame,
  signIn,
  storedText,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

/** The contexts of a test. A context made by hand is not closed with it. */
const contexts: BrowserContext[] = [];
test.afterEach(async () => {
  for (const context of contexts.splice(0)) await context.close();
});

/**
 * Waits until the shell has opened the game: the role banner only draws from a
 * loaded game. The app has traded the refresh cookie for a session by then, and
 * leaving earlier would abandon a rotated token. A frame that says the game
 * did not open (or the page's error frame) ends the wait at once, with that
 * said, instead of after a timeout.
 */
async function gameReady(page: Page): Promise<void> {
  const banner = page.locator("[data-role][data-phase]");
  const stopped = page.locator(
    "[data-testid=error-frame], [data-testid=game-state]:not([data-state=loading])",
  );
  await expect(banner.or(stopped).first()).toBeVisible({ timeout: 30_000 });
  expect(await stopped.count(), "the game did not open").toBe(0);
  await expect(banner).toBeVisible();
}

/** Opens the game in a fresh context of the same browser, signed in. */
async function join(
  browser: import("@playwright/test").Browser,
  email: string,
  gameId: string,
): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  contexts.push(context);
  const page = await context.newPage();
  await signIn(page, email);
  // The run's panel and actions are in the Game tab.
  await page.goto(`${env.webUrl}/games/${gameId}/score`);
  await gameReady(page);
  return page;
}

test.describe("the hiding period", () => {
  test("both sides on the sim clock: start, declare, lock", async ({ browser }) => {
    const game = await seedGame();
    const hider = await join(browser, game.hider.email, game.gameId);
    const seeker = await join(browser, game.seeker.email, game.gameId);

    // Roles: the banner says which side you are on, and the hider's tint.
    await expect(hider.locator("[data-role=hider][data-phase]")).toBeVisible();
    await expect(seeker.locator("[data-role=seeker][data-phase]"))
      .toBeVisible();

    // The third tab follows the role.
    await expect(
      hider.getByRole("navigation").getByRole("button", { name: /hand/i }),
    ).toBeVisible();
    await expect(
      seeker.getByRole("navigation").getByRole("button", {
        name: /questions/i,
      }),
    )
      .toBeVisible();
    await expect(
      hider.getByRole("navigation").getByRole("button", { name: /questions/i }),
    ).toHaveCount(
      0,
    );

    // Planning: only the hider can start the hiding period.
    await expect(hider.getByTestId("start-hiding")).toBeVisible();
    await expect(seeker.getByTestId("planning-panel")).toBeVisible();
    await expect(seeker.getByTestId("start-hiding")).toHaveCount(0);
    await hider.getByTestId("start-hiding").getByRole("button").click();

    // Both sides count down the same hiding period.
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-panel")).toHaveAttribute(
      "data-role",
      "seeker",
    );

    // The Map tab is the map alone, with a chip for the hiding period that
    // leads back to the Game tab.
    await seeker.getByRole("navigation").getByRole("button", { name: /^map$/i })
      .click();
    const chip = seeker.getByTestId("map-status");
    await expect(chip).toHaveAttribute("data-kind", "hiding");
    await expect(seeker.getByTestId("hiding-panel")).toHaveCount(0);
    await chip.click();
    await expect(seeker).toHaveURL(/\/score$/);
    await expect(seeker.getByTestId("hiding-panel")).toBeVisible();

    // The hider declares a station found in the station search. The page
    // holds no list: the field-looking button opens the search overlay.
    const picker = hider.getByTestId("station-picker");
    await expect(picker.getByRole("listbox")).toHaveCount(0);
    await expect(picker.getByRole("radio")).toHaveCount(0);
    const trigger = picker.getByTestId("station-search").getByRole("button");
    await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await trigger.click();
    const overlay = hider.getByTestId("search-overlay");
    await expect(overlay).toHaveAttribute("role", "dialog");
    const field = overlay.getByRole("combobox");
    await expect(field).toBeFocused();
    // Escape leaves it without a choice.
    await hider.keyboard.press("Escape");
    await expect(overlay).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(picker.getByTestId("station-choice")).toHaveCount(0);
    const { id: stationId, name: stationName } = await chooseStation(hider);
    expect(stationName).not.toBe("");
    // The choice shows on the page until it is declared.
    await expect(picker.getByTestId("station-choice")).toContainText(
      stationName,
    );
    await hider.getByTestId("declare-station").getByRole("button").click();
    await expect(hider.getByTestId("declared-station")).toContainText(
      stationName,
    );

    // The seeker was never sent the station.
    await expect(seeker.getByTestId("declared-station")).toHaveCount(0);
    await expect(seeker.getByTestId("station-picker")).toHaveCount(0);
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    const kept = await storedText(seeker);
    expect(kept).not.toContain(stationId);
    expect(kept).not.toContain("HiderStationDeclared");

    // The hiding period ends: the declared station is the zone, at once.
    await clock.advance("PT30M");
    await expect(hider.getByTestId("seeking-panel")).toBeVisible();
    await expect(hider.getByTestId("zone-station")).toContainText(stationName);
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible();
    await expect(seeker.getByTestId("confirming")).toHaveCount(0);
    await expect(hider.getByTestId("station-sheet")).toHaveCount(0);

    // Still nothing of it on the seeker's side.
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    expect(await storedText(seeker)).not.toContain(stationId);
  });

  test("a hider who has not declared confirms a station when it ends", async ({ browser }) => {
    const game = await seedGame();
    const hider = await join(browser, game.hider.email, game.gameId);
    const seeker = await join(browser, game.seeker.email, game.gameId);

    await hider.getByTestId("start-hiding").getByRole("button").click();
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-countdown")).toBeVisible();

    await clock.advance("PT30M");

    // The hider is blocked until a station is declared. The seekers wait.
    const sheet = hider.getByTestId("station-sheet");
    await expect(sheet).toBeVisible();
    await expect(seeker.getByTestId("confirming")).toBeVisible();
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible();

    // One sheet, over every tab, in one form for the width: a side panel that
    // hides to a tab at the edge, a bottom sheet on a phone.
    const title = /hiding period over/i;
    const edgeTab = hider.getByRole("button", { name: title });
    await hider.getByRole("button", { name: "Hide panel" }).click();
    await expect(edgeTab).toBeVisible();
    const nav = (name: RegExp) =>
      hider.getByRole("navigation").getByRole("button", { name }).click();
    await nav(/^feed$/i);
    await expect(hider).toHaveURL(/\/feed$/);
    await expect(sheet).toHaveCount(1);
    await expect(edgeTab).toHaveCount(1);
    await hider.setViewportSize({ width: 400, height: 800 });
    await expect(hider.getByRole("dialog", { name: title })).toBeVisible();
    await expect(sheet).toHaveCount(1);
    await expect(edgeTab).toHaveCount(0);
    await hider.setViewportSize({ width: 1280, height: 720 });
    await expect(edgeTab).toHaveCount(1);
    await nav(/^map$/i);
    await expect(sheet).toHaveCount(1);
    await expect(edgeTab).toHaveCount(1);
    await edgeTab.click();
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveCount(1);

    const { id: stationId, name: stationName } = await chooseStation(sheet);
    await sheet.getByTestId("declare-station").getByRole("button").click();

    await expect(hider.getByTestId("station-sheet")).toHaveCount(0);
    // The zone is named in the run's panel, in the Game tab.
    await nav(/^game$/i);
    await expect(hider.getByTestId("zone-station")).toContainText(stationName);
    await expect(seeker.getByTestId("confirming")).toHaveCount(0);
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    expect(await storedText(seeker)).not.toContain(stationId);
  });

  test("a seeker's address for the hider's tabs is not found", async ({ browser }) => {
    const game = await seedGame();
    const seeker = await join(browser, game.seeker.email, game.gameId);
    await seeker.goto(`${env.webUrl}/games/${game.gameId}/hand`);
    await expect(seeker.getByTestId("error-frame")).toBeVisible();
  });
});
