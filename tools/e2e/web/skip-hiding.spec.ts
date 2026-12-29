// Skipping the hiding period for testing (local and staging only) against the
// local stack: the hider confirms a station, anyone who knows it can end the
// rest of the period, and seeking starts on both devices without the clock
// moving. Copy is draft, so the checks use roles, landmarks and test ids.
import { expect, test } from "@playwright/test";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  holdConfirm,
  openGame,
  seedGame,
} from "../src/game-setup.ts";

const env = e2eEnv();

test.describe.configure({ timeout: 120_000 });

test.describe("skipping the hiding period (testing)", () => {
  test.afterEach(closeContexts);

  test("after the station is confirmed, a hold ends it and seeking starts on both devices", async ({ browser }) => {
    const game = await seedGame();
    const hider = await openGame(browser, game.hider.email, game.gameId);
    const seeker = await openGame(browser, game.seeker.email, game.gameId);

    // No hiding period yet, so nothing to skip.
    await expect(hider.getByTestId("skip-hiding")).toHaveCount(0);
    await hider.getByTestId("start-hiding").getByRole("button").click();
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-countdown")).toBeVisible();

    // The period is running, but the station is not confirmed.
    await expect(hider.getByTestId("map-simulation")).toBeVisible();
    await expect(hider.getByTestId("skip-hiding")).toHaveCount(0);

    await declareFirstStation(hider);
    await expect(hider.getByTestId("skip-hiding")).toBeVisible();
    // The seekers were never sent the station, so their device cannot know.
    await expect(seeker.getByTestId("skip-hiding")).toHaveCount(0);

    await holdConfirm(hider.getByTestId("skip-hiding"));

    // Seeking started on both sides, and the zone is the declared station.
    await expect(hider.getByTestId("seeking-panel")).toBeVisible();
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible();
    await expect(hider.getByTestId("zone-station")).toBeVisible();
    await expect(hider.getByTestId("skip-hiding")).toHaveCount(0);
    await expect(seeker.locator("[data-role=seeker][data-phase=seeking]"))
      .toBeVisible();

    // The audit log says it was a test, next to the end it caused.
    await hider.goto(`${env.webUrl}/games/${game.gameId}/audit`);
    const skipped = hider.locator(
      "[data-testid=audit-entry][data-type=TestHidingSkipped]",
    );
    await expect(skipped).toBeVisible();
    await expect(skipped).toHaveAttribute("data-group", "testing");
    await expect(
      hider.locator("[data-testid=audit-entry][data-type=HidingPeriodEnded]"),
    ).toBeVisible();
  });
});
