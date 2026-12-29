// Pictures of the multi-day screens for the design review (SCR-14): the Game
// tab with its timers, the strip chip, the rest and the pause, at a phone and a
// desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr14-shots pnpm e2e:web -- --project=chromium multi-day-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  moveClock,
  openGame,
  seedGame,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
const dir = process.env["E2E_SHOTS_DIR"];
const WAIT = { timeout: 20_000 };

test.skip(dir === undefined, "E2E_SHOTS_DIR is not set");
test.describe.configure({ timeout: 180_000 });
test.afterEach(closeContexts);

async function shoot(page: Page, state: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.waitForTimeout(1200);
      await page.screenshot({
        path: `${dir}/app-${state}-${width}-${scheme}.png`,
      });
    }
  }
}

const NAMES = ["Ana", "Leo", "Mia", "Sam"];

/** Four players with names, two a side, the hider's station declared. */
async function roster(
  browser: import("@playwright/test").Browser,
  schedule?: NonNullable<Parameters<typeof seedGame>[0]>["schedule"],
) {
  const game = await seedGame({
    players: 4,
    ...(schedule === undefined ? {} : { schedule }),
  });
  const seats = [
    { player: game.hider, name: NAMES[0]! },
    { player: game.hiderMates[0]!, name: NAMES[1]! },
    { player: game.seeker, name: NAMES[2]! },
    { player: game.seekerMates[0]!, name: NAMES[3]! },
  ];
  const [hider, hiderMate, seeker, seekerMate] = await Promise.all(
    seats.map(({ player, name }) =>
      openGame(browser, player.email, game.gameId, { name })
    ),
  ) as [Page, Page, Page, Page];
  await hider.getByTestId("start-hiding").getByRole("button").click();
  await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
  await declareFirstStation(hider);
  await moveClock(clock, "PT30M", [hider, hiderMate, seeker, seekerMate]);
  return { game, hider, hiderMate, seeker, seekerMate };
}

test("multi-day screens", async ({ browser }) => {
  mkdirSync(dir!, { recursive: true });
  const { game, hider, hiderMate, seeker, seekerMate } = await roster(
    browser,
    {
      days: [
        { startsIn: "-PT30M", endsIn: "PT3H" },
        { startsIn: "PT12H", endsIn: "PT20H" },
      ],
      hardOutIn: "PT30H",
    },
  );
  const all = [hider, hiderMate, seeker, seekerMate];
  await seeker.getByRole("navigation").getByRole("button", { name: /^game$/i })
    .click();
  await expect(seeker.getByTestId("days-panel")).toBeVisible(WAIT);
  await shoot(seeker, "game-tab");

  await moveClock(clock, "PT2H5M", all);
  await expect(seeker.getByTestId("day-chips")).toBeVisible(WAIT);
  await shoot(seeker, "chip");

  await moveClock(clock, "PT30M", all);
  await expect(seeker.locator("[data-kind=rest]")).toBeVisible(WAIT);
  await shoot(seeker, "rest");
  const host = game.players[0]!.email === game.hider.email ? hider : seeker;
  await host.locator("[data-kind=rest]").getByRole("button", {
    name: /in position/i,
  }).click();
  await expect(host.locator("[data-kind=rest]")).toContainText("You confirmed");
  await shoot(host, "rest-confirmed");
  await host.locator("[data-kind=rest]").getByRole("button", {
    name: /start game day/i,
  }).click();
  await shoot(host, "rest-host-start");
});

test("pause screens", async ({ browser }) => {
  mkdirSync(dir!, { recursive: true });
  const { game, hider, seeker } = await roster(browser);
  const hostIsHider = game.players[0]!.email === game.hider.email;
  const host = hostIsHider ? hider : seeker;
  const pauser = hostIsHider ? seeker : hider;
  await pauser.getByRole("navigation").getByRole("button", { name: /^game$/i })
    .click();
  await pauser.getByTestId("pause-control").getByRole("button", {
    name: /pause game/i,
  }).click();
  await expect(pauser.getByTestId("pause-sheet")).toBeVisible();
  await shoot(pauser, "pause-sheet");
  await pauser.getByTestId("pause-sheet").getByRole("button", {
    name: /pause now/i,
  }).click();
  await expect(pauser.locator("[data-kind=pause]")).toBeVisible(WAIT);
  await expect(host.locator("[data-kind=pause]")).toBeVisible(WAIT);
  await shoot(pauser, "paused");
  await shoot(host, "paused-host");
});
