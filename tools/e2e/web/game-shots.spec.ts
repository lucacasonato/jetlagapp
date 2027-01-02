// Pictures of the game shell for the design review (SCR-07a): every state of
// the hiding period for both roles, in the three looks, at a phone and a
// desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-07a-shots pnpm e2e:web -- --project=chromium game-shots.spec.ts
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { chooseStation, seedGame, signIn } from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

interface Seat {
  role: "hider" | "seeker";
  page: Page;
}

async function seat(
  browser: Browser,
  look: Look,
  role: "hider" | "seeker",
  email: string,
  gameId: string,
): Promise<Seat> {
  const userAgent = LOOKS[look];
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    deviceScaleFactor: 2,
    ...(userAgent === undefined ? {} : { userAgent, hasTouch: true }),
  });
  const page = await context.newPage();
  await signIn(page, email);
  await page.goto(`${env.webUrl}/games/${gameId}/score`);
  await expect(page.locator("[data-role][data-phase]")).toBeVisible({
    timeout: 30_000,
  });
  return { role, page };
}

async function seats(browser: Browser, look: Look) {
  const game = await seedGame();
  const hider = await seat(
    browser,
    look,
    "hider",
    game.hider.email,
    game.gameId,
  );
  const seeker = await seat(
    browser,
    look,
    "seeker",
    game.seeker.email,
    game.gameId,
  );
  return { hider, seeker };
}

async function shoot(
  all: readonly Seat[],
  look: Look,
  state: string,
): Promise<void> {
  for (const { role, page } of all) {
    for (const width of [390, 1280]) {
      for (const scheme of ["light", "dark"] as const) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 800,
        });
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(250);
        await page.screenshot({
          path: `${dir}/${state}-${role}-${look}-${width}-${scheme}.png`,
        });
      }
    }
  }
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(240_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: planning, hiding, declared, seeking`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const { hider, seeker } = await seats(browser, look);
      const both = [hider, seeker];
      await expect(hider.page.getByTestId("start-hiding")).toBeVisible();
      await expect(seeker.page.getByTestId("planning-panel")).toBeVisible();
      await shoot(both, look, "1-planning");

      await hider.page.getByTestId("start-hiding").getByRole("button").click();
      const trigger = hider.page.getByTestId("station-search").getByRole(
        "button",
      );
      await expect(trigger).toBeVisible();
      await expect(seeker.page.getByTestId("hiding-countdown")).toBeVisible();
      await shoot(both, look, "2-hiding");

      // The station search: nothing typed, typing, the results.
      const overlay = hider.page.getByTestId("search-overlay");
      await trigger.click();
      await expect(overlay).toBeVisible();
      await shoot([hider], look, "2a-search-empty");
      await overlay.getByRole("combobox").fill("mo");
      await shoot([hider], look, "2b-search-typing");
      await overlay.getByRole("combobox").fill("a");
      await expect(overlay.getByRole("option").first()).toBeVisible();
      await shoot([hider], look, "2c-search-results");
      await hider.page.keyboard.press("Escape");
      await expect(overlay).toHaveCount(0);

      await chooseStation(hider.page, { index: 2 });
      await shoot([hider], look, "3-hiding-chosen");

      await hider.page.getByTestId("declare-station").getByRole("button")
        .click();
      await expect(hider.page.getByTestId("declared-station")).toBeVisible();
      await shoot([hider], look, "4-hiding-declared");

      await clock.advance("PT30M");
      await expect(hider.page.getByTestId("zone-station")).toBeVisible();
      await expect(seeker.page.getByTestId("seeking-panel")).toBeVisible();
      await shoot(both, look, "5-seeking");
    });

    test(`${look}: the hiding period ends without a station`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const { hider, seeker } = await seats(browser, look);
      await hider.page.getByTestId("start-hiding").getByRole("button").click();
      await expect(seeker.page.getByTestId("hiding-countdown")).toBeVisible();
      await clock.advance("PT30M");
      await expect(hider.page.getByTestId("station-sheet")).toBeVisible();
      await expect(seeker.page.getByTestId("confirming")).toBeVisible();
      await shoot([hider, seeker], look, "6-confirm-station");
    });
  }
});
