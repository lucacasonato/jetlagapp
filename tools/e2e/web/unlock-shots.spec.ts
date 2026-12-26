// Pictures of the guided unlock for the design review (SCR-02): the lock state
// of room creation, the question, a wrong word, the cooldown, the success with
// the expansion offer, and the two onboarding questions, in the three looks, at
// a phone and a desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is
// set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-02-shots pnpm e2e:web -- --project=chromium unlock-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signInWithMaps } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { newEmail, signIn } from "../src/game-setup.ts";
import { forgetAttempts, rightWord, seedBank } from "../src/unlock.ts";
import { WRONG_WORD } from "../src/unlock-bank.ts";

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

async function shoot(page: Page, look: Look, state: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${dir}/${state}-${look}-${width}-${scheme}.png`,
      });
    }
  }
}

async function answer(page: Page, word: string): Promise<void> {
  await page.getByLabel("Word").fill(word);
  await page.getByRole("button", { name: "Check" }).click();
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);
  test.beforeAll(seedBank);
  test.beforeEach(forgetAttempts);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: room lock, question, wrong, cooldown, success`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const userAgent = LOOKS[look];
      await clock.advance("PT2M");
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        ...(userAgent === undefined
          ? {}
          : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
      });
      await signInWithMaps(context, env, { products: [] });
      const page = await context.newPage();

      await page.goto(`${env.webUrl}/rooms/new`);
      await expect(page.getByTestId("room-create-locked")).toBeVisible();
      await shoot(page, look, "1-room-locked");

      await page.goto(`${env.webUrl}/unlock?next=%2Frooms%2Fnew`);
      await expect(page.getByTestId("unlock-prompt")).toBeVisible();
      await shoot(page, look, "2-question");

      await answer(page, WRONG_WORD);
      await expect(page.getByText(/not it/i)).toBeVisible();
      await shoot(page, look, "3-wrong");

      for (let tries = 0; tries < 2; tries++) {
        await page.getByTestId("unlock-prompt").waitFor();
        await answer(page, WRONG_WORD);
        await page.waitForTimeout(300);
      }
      await expect(page.getByTestId("unlock-challenge").getByText(/Too many/))
        .toBeVisible();
      await shoot(page, look, "4-cooldown");

      await clock.advance("PT16M");
      await page.reload();
      await answer(page, await rightWord(page));
      await expect(page.getByTestId("unlock-success")).toBeVisible();
      await shoot(page, look, "5-success");
      await context.close();
    });

    test(`${look}: onboarding questions`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const userAgent = LOOKS[look];
      await clock.advance("PT2M");
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        ...(userAgent === undefined
          ? {}
          : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
      });
      const page = await context.newPage();
      await signIn(page, newEmail(), { name: null });
      await page.goto(`${env.webUrl}/`);
      await page.getByLabel("Display name").fill("Mia");
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByTestId("unlock-own")).toBeVisible();
      await shoot(page, look, "6-own");
      await page.getByRole("button", { name: /^No/ }).click();
      await expect(page.getByTestId("unlock-skipped")).toBeVisible();
      await shoot(page, look, "7-skipped");
      await context.close();
    });
  }
});
