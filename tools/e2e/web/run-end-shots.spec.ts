// Pictures of the end of a run and of the game for the design review
// (SCR-07b): every state, for both roles, in the three looks, at a phone and a
// desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-07b-shots pnpm e2e:web -- --project=chromium run-end-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  holdConfirm,
  moveClock,
  playUntilSeeking,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
const dir = process.env["E2E_SHOTS_DIR"];
const WAIT = { timeout: 20_000 };

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

interface Seat {
  role: string;
  page: Page;
}

async function shoot(
  all: readonly Seat[],
  look: Look,
  state: string,
  options: { tall?: boolean; scrollTo?: string } = {},
): Promise<void> {
  for (const { role, page } of all) {
    for (const width of [390, 1280]) {
      for (const scheme of ["light", "dark"] as const) {
        await page.setViewportSize({
          width,
          height: options.tall === true ? 1500 : width === 390 ? 844 : 800,
        });
        await page.emulateMedia({ colorScheme: scheme });
        if (options.scrollTo !== undefined) {
          await page.getByTestId(options.scrollTo).scrollIntoViewIfNeeded();
        }
        await page.waitForTimeout(250);
        await page.screenshot({
          path: `${dir}/${state}-${role}-${look}-${width}-${scheme}.png`,
        });
      }
    }
  }
}

test.describe("pictures", () => {
  test.afterEach(closeContexts);
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(360_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: from seeking to the winner`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const userAgent = LOOKS[look];
      const { hider, seeker } = await playUntilSeeking(browser, {
        ...(userAgent === undefined
          ? {}
          : { look: { userAgent, deviceScaleFactor: 2 } }),
      });
      // Names the seats by what they do in run 1; run 2 swaps them.
      const a = { role: "hider", page: hider };
      const b = { role: "seeker", page: seeker };
      await shoot([a, b], look, "1-seeking");
      // The actions sit under the clock: scroll them into view as a player would.
      await shoot([a, b], look, "1b-seeking-scrolled", {
        scrollTo: "claim-found",
      });

      await moveClock(clock, "PT20M", [hider, seeker]);
      await hider.getByTestId("start-end-game").getByRole("button").click();
      await expect(hider.getByTestId("end-game-started")).toBeVisible(WAIT);
      await shoot([a], look, "2-end-game");

      await holdConfirm(seeker.getByTestId("claim-found"));
      await expect(hider.getByTestId("found-sheet")).toBeVisible(WAIT);
      await expect(seeker.getByTestId("claim-waiting")).toBeVisible(WAIT);
      await shoot([a, b], look, "3-found-claim");

      await hider.getByTestId("confirm-found").getByRole("button").click();
      await expect(hider.getByTestId("run-summary")).toBeVisible(WAIT);
      await expect(seeker.getByTestId("run-summary")).toBeVisible(WAIT);
      // The rows cut in and the total counts up first.
      await hider.waitForTimeout(2000);
      await shoot([a, b], look, "4-run-summary", { tall: true });

      await hider.getByTestId("run-continue").getByRole("button").click();
      await seeker.getByTestId("run-continue").getByRole("button").click();
      await expect(seeker.getByTestId("next-run")).toBeVisible(WAIT);
      await shoot([a, b], look, "5-next-run");

      await holdConfirm(seeker.getByTestId("start-now"));
      await declareFirstStation(seeker);
      await moveClock(clock, "PT30M", [hider, seeker]);
      await expect(seeker.getByTestId("seeking-panel")).toBeVisible(WAIT);
      await moveClock(clock, "PT10M", [hider, seeker]);
      await holdConfirm(seeker.getByTestId("claim-found"));
      await expect(hider.getByTestId("found-sheet")).toBeVisible(WAIT);
      await hider.getByTestId("confirm-found").getByRole("button").click();
      await expect(hider.getByTestId("run-summary")).toBeVisible(WAIT);
      await expect(seeker.getByTestId("run-summary")).toBeVisible(WAIT);
      await hider.waitForTimeout(2000);
      await shoot([a, b], look, "6-run-summary-2", { tall: true });

      await hider.getByTestId("run-continue").getByRole("button").click();
      await seeker.getByTestId("run-continue").getByRole("button").click();
      await expect(hider.getByRole("dialog")).toBeVisible(WAIT);
      await expect(seeker.getByRole("dialog")).toBeVisible(WAIT);
      await hider.waitForTimeout(1500);
      await shoot([a, b], look, "7-game-over");

      await hider.getByRole("dialog").getByRole("button").first().click();
      await seeker.getByRole("dialog").getByRole("button").first().click();
      await expect(hider.getByTestId("standings")).toBeVisible(WAIT);
      await shoot([a, b], look, "8-game-tab", { tall: true });
    });
  }
});
