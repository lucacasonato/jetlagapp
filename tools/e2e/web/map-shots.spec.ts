// Pictures of the in-game map for the design review (SCR-08): the hider and a
// seeker while seeking (the seeker with an answered radar), in the
// three looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-08-shots pnpm e2e:web -- --project=chromium map-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { sessionOf } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  answerWaitingQuestion,
  closeContexts,
  playUntilSeeking,
  SEEKERS,
} from "../src/game-setup.ts";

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

test.afterEach(closeContexts);

/** Draws the map where it waits to be asked for (WebGL on the CPU). */
async function draw(page: Page): Promise<void> {
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
}

async function shoot(
  pages: readonly [string, Page][],
  look: Look,
  state: string,
): Promise<void> {
  for (const [role, page] of pages) {
    await draw(page);
    for (const width of [390, 1280]) {
      for (const scheme of ["light", "dark"] as const) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 800,
        });
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(250);
        await expect(
          page.getByTestId("game-map").locator("[data-tiles]"),
        ).toHaveAttribute("data-tiles", "idle", { timeout: 15_000 })
          .catch(() => undefined);
        await page.screenshot({
          path: `${dir}/${state}-${role}-${look}-${width}-${scheme}.png`,
        });
      }
    }
  }
}

/** The Game tab, where the map's settings are, with its legend open. */
async function shootGameTab(page: Page, look: Look): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /game/i })
    .click();
  const settings = page.getByTestId("map-settings");
  await expect(settings).toHaveAttribute("data-state", "ready", {
    timeout: 30_000,
  });
  const legend = page.getByTestId("map-legend").getByRole("button").first();
  if ((await legend.getAttribute("aria-expanded")) !== "true") {
    await legend.click();
  }
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : 800,
      });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(250);
      await page.screenshot({
        path: `${dir}/game-tab-hider-${look}-${width}-${scheme}.png`,
      });
    }
  }
  // The layer list, as it opens on this look.
  await settings.getByRole("button").first().click();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${dir}/game-tab-layers-${look}-1280-dark.png`,
  });
  await page.keyboard.press("Escape");
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: seeking with an answered radar`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const userAgent = LOOKS[look];
      const { game, hider, seeker } = await playUntilSeeking(browser, {
        position: SEEKERS,
        ...(userAgent === undefined
          ? {}
          : { look: { userAgent, deviceScaleFactor: 2 } }),
      });
      const session = await sessionOf(
        seeker.context(),
        env,
        game.seeker.email,
      );
      // A position is only sent to sockets that are open at the time, and the
      // hider's may still be reconnecting after the clock moved: send again
      // until it shows.
      let batchSeq = 0;
      await expect(async () => {
        const { now } = await clock.now();
        await session.call("POST", `/v1/games/${game.gameId}/locations`, {
          batchSeq: batchSeq++,
          fixes: [{
            at: now,
            lat: SEEKERS.latitude,
            lng: SEEKERS.longitude,
            acc: 8,
            src: "fg",
          }],
        });
        // The hider before the answer: after it a reward draw covers the map.
        await expect(hider.getByTestId("game-map")).toHaveAttribute(
          "data-players",
          /seekers/,
          { timeout: 3_000 },
        );
      }).toPass({ timeout: 30_000 });
      // The hider's own dot comes from the device: follow it.
      await hider.context().grantPermissions(["geolocation"]);
      await hider.context().setGeolocation({
        latitude: SEEKERS.latitude - 0.006,
        longitude: SEEKERS.longitude - 0.004,
        accuracy: 8,
      });
      await draw(hider);
      await hider.getByTestId("game-map").getByRole("button", {
        name: /location/i,
      }).click();
      await expect(hider.getByTestId("outside-zone")).toBeVisible()
        .catch(() => undefined);
      await shoot([["hider", hider]], look, "seeking");
      await shootGameTab(hider, look);
      await hider.getByRole("navigation").getByRole("button", { name: /map/i })
        .click();
      await seeker.getByRole("navigation").getByRole("button", {
        name: /questions/i,
      }).click();
      const catalog = seeker.getByTestId("question-catalog");
      await catalog.getByRole("button", { name: /radar/i }).first().click();
      await catalog.locator("li[data-category=radar]").first().getByRole(
        "button",
        { name: /^ask$/i },
      ).click();
      const sheet = seeker.getByTestId("ask-sheet");
      // The pictures of the hider took a while: the seeker's fix is old.
      const update = sheet.getByRole("button", { name: /update/i });
      if (await update.isVisible()) await update.click();
      await expect(sheet).toHaveAttribute("data-state", "valid");
      await sheet.getByRole("button", { name: /^ask$/i }).click();
      await expect(sheet).toBeHidden();
      await answerWaitingQuestion(hider, game);
      await seeker.getByRole("navigation").getByRole("button", { name: /map/i })
        .click();
      await expect(seeker.getByTestId("game-map")).toHaveAttribute(
        "data-questions",
        "1",
      );
      await expect(seeker.getByTestId("game-map")).toHaveAttribute(
        "data-remaining",
        /\d/,
        { timeout: 20_000 },
      );
      await shoot([["seeker", seeker]], look, "seeking");
    });
  }
});
