// Pictures of the Questions tab for the design review (SCR-10): the catalog,
// the ask sheet in its states, the thermometer and the history, for a seeker in
// the three looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-10-shots pnpm e2e:web -- --project=chromium questions-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  answerWaitingQuestion,
  closeContexts,
  playUntilSeeking,
  type Position,
  SEEKERS,
  showTab,
} from "../src/game-setup.ts";

const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const FAR: Position = { ...SEEKERS, longitude: SEEKERS.longitude + 0.0165 };
const NEAR: Position = { ...SEEKERS, longitude: SEEKERS.longitude + 0.004 };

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

test.describe("pictures", () => {
  test.afterEach(closeContexts);
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: catalog, sheets, history, thermometer`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const userAgent = LOOKS[look];
      const { game, hider, seeker } = await playUntilSeeking(browser, {
        position: SEEKERS,
        ...(userAgent === undefined
          ? {}
          : { look: { userAgent, deviceScaleFactor: 2 } }),
      });
      const catalog = seeker.getByTestId("question-catalog");
      await seeker.getByRole("navigation").getByRole("button", {
        name: /questions/i,
      }).click();
      await expect(seeker.getByTestId("questions-tab")).toBeVisible();
      await shoot(seeker, look, "1-catalog");

      await catalog.getByRole("button", { name: /radar/i }).first().click();
      await expect(catalog.locator("li[data-category=radar]").first())
        .toBeVisible();
      await shoot(seeker, look, "2-catalog-radar");

      // A matching question the map has features for: the "uses" block.
      await catalog.getByRole("button", { name: /matching/i }).first().click();
      const museum = catalog.locator('li[data-question="matching.museum"]');
      await expect(museum).toBeVisible();
      await shoot(seeker, look, "3-catalog-matching");
      await museum.getByRole("button", { name: /^ask$/i }).click();
      const sheet = seeker.getByTestId("ask-sheet");
      await expect(sheet.getByTestId("location-note")).toHaveAttribute(
        "data-state",
        "fix",
      );
      await seeker.waitForTimeout(800);
      await shoot(seeker, look, "4-ask-matching");
      await seeker.getByRole("button", { name: /close/i }).click();
      await expect(seeker.getByTestId("ask-sheet")).toBeHidden();

      // A category the map has nothing for: what that means for the answer.
      await catalog.locator('li[data-question="matching.commercial_airport"]')
        .getByRole("button", { name: /^ask$/i }).click();
      await expect(seeker.getByTestId("ask-sheet").getByTestId("location-note"))
        .toHaveAttribute("data-state", "fix");
      await seeker.waitForTimeout(800);
      await shoot(seeker, look, "4b-ask-matching-empty");
      await seeker.getByRole("button", { name: /close/i }).click();
      await expect(seeker.getByTestId("ask-sheet")).toBeHidden();

      // A custom radar distance.
      await catalog.getByRole("button", { name: /radar/i }).first().click();
      await catalog.locator('li[data-question="radar.choose"]').getByRole(
        "button",
        { name: /^ask$/i },
      ).click();
      await expect(seeker.getByTestId("ask-sheet")).toHaveAttribute(
        "data-state",
        "valid",
      );
      await shoot(seeker, look, "5-ask-custom-radar");
      await seeker.getByRole("button", { name: /close/i }).click();

      // What counts.
      await catalog.locator("li[data-category=radar]").first().getByRole(
        "button",
        { name: /what counts/i },
      ).click();
      await expect(seeker.getByTestId("what-counts")).toBeVisible();
      await shoot(seeker, look, "6-what-counts");
      await seeker.keyboard.press("Escape");
      await expect(seeker.getByTestId("what-counts")).toBeHidden();

      // The thermometer: start sheet, too short, far enough.
      await catalog.getByRole("button", { name: /thermometer/i }).first()
        .click();
      await catalog.locator("li[data-category=thermometer]").first()
        .getByRole("button", { name: /^ask$/i }).click();
      await expect(seeker.getByTestId("ask-sheet")).toHaveAttribute(
        "data-state",
        "valid",
      );
      await shoot(seeker, look, "7-ask-thermometer");
      // The device reports a fresh position, as a walking one would.
      await seeker.context().setGeolocation(SEEKERS);
      await seeker.waitForTimeout(300);
      await seeker.getByTestId("ask-sheet").getByRole("button", {
        name: /start thermometer/i,
      }).click();
      await expect(seeker.getByTestId("thermometer")).toBeVisible();
      await shoot(seeker, look, "8-thermometer-start");
      await seeker.context().setGeolocation(NEAR);
      await expect(seeker.getByTestId("thermometer")).toContainText(/m/);
      await seeker.waitForTimeout(600);
      await shoot(seeker, look, "9-thermometer-short");
      await seeker.context().setGeolocation(FAR);
      await expect(seeker.getByTestId("thermometer")).toHaveAttribute(
        "data-ready",
        "true",
      );
      await shoot(seeker, look, "10-thermometer-ready");
      // A tap on the strip opens the rest of it.
      await seeker.getByTestId("thermometer-toggle").getByRole("button")
        .click();
      await expect(seeker.getByTestId("cancel-thermometer")).toBeVisible();
      await shoot(seeker, look, "10b-thermometer-expanded");
      await seeker.getByTestId("thermometer-toggle").getByRole("button")
        .click();

      // Asked: waiting for the hider, one question at a time.
      await seeker.getByTestId("finish-thermometer").getByRole("button")
        .click();
      await expect(seeker.getByTestId("thermometer")).toHaveCount(0);
      await seeker.getByTestId("questions-gate").scrollIntoViewIfNeeded();
      await shoot(seeker, look, "11-catalog-pending");
      await showTab(seeker, /history/i);
      await shoot(seeker, look, "12-history-pending");

      await answerWaitingQuestion(hider, game);
      await expect(
        seeker.getByTestId("question-history").locator(
          "li[data-state=answered]",
        ),
      ).toHaveCount(1);
      await shoot(seeker, look, "13-history-answered");
    });
  }

  test("location off", async ({ browser, browserName }) => {
    test.skip(browserName === "firefox", "no permission error in Firefox");
    mkdirSync(dir!, { recursive: true });
    const { seeker } = await playUntilSeeking(browser);
    await seeker.getByRole("navigation").getByRole("button", {
      name: /questions/i,
    }).click();
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /radar/i }).first().click();
    await catalog.locator("li[data-category=radar]").first().getByRole(
      "button",
      { name: /^ask$/i },
    ).click();
    await expect(seeker.getByTestId("location-note")).toHaveAttribute(
      "data-state",
      "denied",
    );
    await shoot(seeker, "web", "14-location-off");
  });
});
