// Pictures of the full-screen Map tab and the Game tab with the run's panel,
// for the design review: the hider and a seeker while hiding, seeking and in
// the end game, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/map-fullscreen-shots pnpm e2e:web -- --project=chromium fullscreen-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  holdConfirm,
  moveClock,
  openGame,
  seedGame,
  SEEKERS,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
const dir = process.env["E2E_SHOTS_DIR"];
const WAIT = { timeout: 20_000 };

test.afterEach(closeContexts);

async function tab(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name }).click();
}

/** Draws the map where it waits to be asked for (WebGL on the CPU). */
async function draw(page: Page): Promise<void> {
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
}

async function shoot(
  pages: readonly [string, Page][],
  state: string,
): Promise<void> {
  for (const [role, page] of pages) {
    for (const width of [390, 1280]) {
      for (const scheme of ["light", "dark"] as const) {
        await page.setViewportSize({
          width,
          height: width === 390 ? 844 : 800,
        });
        await page.emulateMedia({ colorScheme: scheme });
        await tab(page, /^map$/i);
        await expect(page.getByTestId("game-map")).toHaveAttribute(
          "data-state",
          "ready",
          { timeout: 30_000 },
        );
        await draw(page);
        await expect(
          page.getByTestId("game-map").locator("[data-tiles]"),
        ).toHaveAttribute("data-tiles", "idle", { timeout: 15_000 })
          .catch(() => undefined);
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `${dir}/${state}-${role}-map-${width}-${scheme}.png`,
        });
        await tab(page, /^game$/i);
        await page.waitForTimeout(300);
        await page.screenshot({
          path: `${dir}/${state}-${role}-game-${width}-${scheme}.png`,
        });
      }
    }
  }
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(600_000);

  test("hiding, seeking and the end game, both sides", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const game = await seedGame();
    const hider = await openGame(browser, game.hider.email, game.gameId);
    const seeker = await openGame(browser, game.seeker.email, game.gameId, {
      position: SEEKERS,
    });
    await hider.getByTestId("start-hiding").getByRole("button").click();
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible(WAIT);
    await shoot([["hider", hider], ["seeker", seeker]], "hiding");

    await tab(hider, /^game$/i);
    await declareFirstStation(hider);
    await moveClock(clock, "PT30M", [hider, seeker]);
    await expect(hider.getByTestId("seeking-panel")).toBeVisible(WAIT);
    await shoot([["hider", hider], ["seeker", seeker]], "seeking");

    await moveClock(clock, "PT20M", [hider, seeker]);
    await tab(hider, /^game$/i);
    await holdConfirm(hider.getByTestId("start-end-game"));
    await expect(hider.getByTestId("end-game-started")).toBeVisible(WAIT);
    await shoot([["hider", hider], ["seeker", seeker]], "endgame");
  });
});
