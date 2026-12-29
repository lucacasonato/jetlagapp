// Pictures of Games, Profile and Rules for the design review (SCR-03), in the
// three looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-03-shots pnpm e2e:web -- --project=chromium home-shots.spec.ts
import { mkdirSync } from "node:fs";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { grantProducts, seedMaps, sessionOf, signIn } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { seedGame, signIn as signInPage } from "../src/game-setup.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

async function shoot(
  page: Page,
  look: Look,
  state: string,
  /** Runs after each resize, for a scroll position the resize would lose. */
  prepare?: () => Promise<void>,
): Promise<void> {
  for (const width of [390, 1280, 1600]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await prepare?.();
      await page.waitForTimeout(450);
      await page.screenshot({
        path: `${dir}/${state}-${look}-${width}-${scheme}.png`,
      });
    }
  }
}

async function open(page: Page, path: string, testId: string): Promise<void> {
  await page.goto(`${env.webUrl}${path}`);
  await expect(page.getByTestId(testId).first()).toBeVisible();
}

async function context(browser: Browser, look: Look) {
  const userAgent = LOOKS[look];
  return await browser.newContext({
    ignoreHTTPSErrors: true,
    ...(userAgent === undefined
      ? {}
      : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
  });
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(900_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: games, profile, rules`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const game = await seedGame();
      const ctx = await context(browser, look);
      const page = await ctx.newPage();
      await signInPage(page, game.hider.email);

      // A live game, and rooms still in their lobby, some with a start.
      const session = await sessionOf(ctx, env, game.hider.email);
      const versions = seedMaps(game.hider.userId, [{
        id: `map_shots_${look}`,
        title: "Zurich",
        stations: 312,
        published: { number: 1, at: "2026-12-12T10:00:00.000Z" },
      }]);
      const mapVersionId = [...versions.values()][0]!;
      for (
        const [name, size, day] of [
          ["Zurich weekend", "M", "2027-01-16"],
          ["Lunch break", "S", null],
        ] as const
      ) {
        await session.refresh();
        await session.call("POST", "/v1/rooms", {
          name,
          mapVersionId,
          size,
          units: "metric",
          timeZone: "Europe/Zurich",
          schedule: {
            days: day === null ? [] : [{
              startsAt: `${day}T09:00:00+01:00[Europe/Zurich]`,
              endsAt: `${day}T19:00:00+01:00[Europe/Zurich]`,
            }],
            hardOutAt: null,
            hardOutRunPolicy: "score_as_found",
          },
        });
      }

      await open(page, "/", "games-home");
      await expect(page.getByTestId("games-upcoming").getByRole("button"))
        .toHaveCount(2);
      await expect(page.getByTestId("games-live")).toContainText(
        /You are (hiding|seeking)/,
      );
      await shoot(page, look, "01-games");

      await open(page, "/maps", "maps-home");
      await expect(page.getByTestId("maps-home")).toHaveAttribute(
        "data-state",
        "ready",
      );
      await shoot(page, look, "09-maps");

      await open(page, "/profile", "profile-home");
      await shoot(page, look, "02-profile");
      await open(page, "/profile/account", "profile-account");
      await expect(page.getByTestId("account-devices")).toContainText(
        "This device",
      );
      await shoot(page, look, "03-account");
      await open(page, "/profile/unlocks", "profile-unlocks");
      await shoot(page, look, "04-unlocks");
      await open(page, "/profile/preferences", "profile-preferences");
      await shoot(page, look, "05-preferences");
      await open(page, "/profile/about", "profile-about");
      await shoot(page, look, "06-about");

      await open(page, "/rules", "rules-home");
      await shoot(page, look, "07-rules");
      await open(page, "/rules/quickstart", "rule-chapter-page");
      await shoot(page, look, "08-chapter");
      await open(page, "/rules/seeking", "rule-chapter-page");
      await shoot(
        page,
        look,
        "09-chapter-diagram",
        async () => {
          await page.locator("[data-article=radar_questions]").evaluate((el) =>
            el.scrollIntoView({ block: "start" })
          );
        },
      );
      await ctx.close();

      // An account with no copy of the game and no rooms.
      const locked = await context(browser, look);
      const lockedPage = await locked.newPage();
      const fresh = await signIn(locked, env, mail, "Grace");
      grantProducts(fresh.account.userId, []);
      await open(lockedPage, "/", "games-home");
      await shoot(lockedPage, look, "10-games-locked");
      await open(lockedPage, "/rules", "rules-home");
      await shoot(lockedPage, look, "11-rules-locked");
      await open(lockedPage, "/rules/hiding", "rule-chapter-page");
      await shoot(lockedPage, look, "12-chapter-locked");
      await locked.close();
    });
  }
});
