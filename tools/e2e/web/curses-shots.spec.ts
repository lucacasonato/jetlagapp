// Pictures of the curses for the design review (SCR-13): the cast sheet at each
// step, the seekers' blocking sheet, the curse page of both sides and the feed
// card and strip, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr13-shots/e2e pnpm e2e:web -- --project=chromium curses-shots.spec.ts
import { mkdirSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { closeContexts, seekingTable } from "../src/game-setup.ts";
import {
  addPhoto,
  castNow,
  castSheet,
  claimClear,
  CURSE,
  curseSheet,
  drawCards,
  handling,
  next,
  open,
  openCurse,
  startCast,
} from "./curses-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];

async function shoot(page: Page, state: string, who: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(500);
      await page.screenshot({
        path: `${dir}/${state}-${who}-${width}-${scheme}.png`,
      });
    }
  }
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);
  test.afterEach(closeContexts);

  test("the luxury car, cast and cleared", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const table = await seekingTable(browser, {
      curse_luxury_car: 1,
      curse_right_turn: 1,
    });
    await drawCards(table, [CURSE.luxuryCar, undefined]);
    await shoot(table.hider, "1-hand", "hider");
    await startCast(table.hider, CURSE.luxuryCar);
    await next(table.hider);
    const sheet = castSheet(table.hider);
    await shoot(table.hider, "3-pay", "hider");
    await addPhoto(table.hider, sheet);
    await next(table.hider);
    await sheet.getByTestId("cast-params").getByRole("textbox").fill(
      "Audi A6, 2019",
    );
    await shoot(table.hider, "5-details", "hider");
    await next(table.hider);
    await shoot(table.hider, "6-review", "hider");
    await castNow(table.hider);

    await curseSheet(table.seeker).waitFor();
    await shoot(table.seeker, "8-blocking", "seeker");
    const panel = handling(curseSheet(table.seeker));
    await addPhoto(table.seeker, panel);
    await shoot(table.seeker, "9-evidence", "seeker");
    await claimClear(panel);
    await shoot(table.seeker, "10-claimed", "seeker");
    await open(table.seeker, /feed/i);
    await shoot(table.seeker, "11-feed", "seeker");
    await openCurse(table.hider);
    await shoot(table.hider, "12-review", "hider");
  });
});
