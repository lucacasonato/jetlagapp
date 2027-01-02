// Pictures of the expansion for the design review (SCR-17): the Time Trap
// placement, the traps in the Game tab and on the map, the hider's secrets and
// the prediction sheet, the Gilded Inquiry's secret pick, the deck sheets of
// the Empty Mind and the Prophet, the Long Shot's guess and the percentage
// bonus in the score, at a phone and a desktop width, light and dark. Off
// unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr17-shots/e2e pnpm e2e:web -- --project=chromium expansion-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  holdConfirm,
  moveClock,
  seekingTable,
} from "../src/game-setup.ts";
import {
  castNow,
  castSheet,
  drawCards,
  next,
  open,
  payByDiscard,
  startCast,
} from "./curses-steps.ts";
import {
  drawUntil,
  EMPTY_MIND_DECK,
  keepPreferring,
  PROPHET_DECK,
  stationNamed,
} from "./expansion-steps.ts";
import {
  hand,
  hold,
  pick,
  playFirst,
  sheetOf,
  showHand,
} from "./hand-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];
const clock = new SimClockClient(e2eEnv().apiUrl);

async function shoot(
  page: Page,
  state: string,
  who: string,
  still = false,
): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      // `still`: the run-end motion cuts the rows in one by one; a picture of
      // the finished breakdown is taken with reduced motion.
      await page.emulateMedia({
        colorScheme: scheme,
        reducedMotion: still ? "reduce" : "no-preference",
      });
      // The run-end total counts up, then rests.
      await page.waitForTimeout(still ? 4000 : 500);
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

  test("the Time Trap, placed, on the map and in the list", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const table = await seekingTable(browser, {
      x_time_trap: 1,
      tb_2_3_5: 1,
    }, { expansion: true });
    await drawCards(table, [/time trap/i]);
    await shoot(table.hider, "01-hand", "hider");
    await playFirst(table.hider);
    await shoot(table.hider, "02-place", "hider");
    await sheetOf(table.hider).getByRole("radio", {
      name: stationNamed(table.station),
    }).check();
    await shoot(table.hider, "03-place-chosen", "hider");
    await table.hider.getByRole("button", { name: /^next(?! card)/i }).click();
    await shoot(table.hider, "04-confirm", "hider");
    await hold(
      table.hider,
      table.hider.getByRole("button", { name: /place time trap/i }),
    );
    await expect(hand(table.hider)).toHaveAttribute("data-count", "0");
    await moveClock(clock, "PT30M", [table.hider, table.seeker]);
    await open(table.seeker, /^game$/i);
    await table.seeker.getByTestId("time-traps").waitFor();
    await shoot(table.seeker, "05-list", "seeker");
    await open(table.hider, /^game$/i);
    await shoot(table.hider, "06-list", "hider");
    await open(table.seeker, /^map$/i);
    await table.seeker.getByTestId("game-map").waitFor();
    // Where WebGL runs on the CPU the map waits to be asked for.
    const ask = table.seeker.getByTestId("map-on-demand");
    await expect(table.seeker.getByTestId("game-map")).toHaveAttribute(
      "data-state",
      "ready",
      { timeout: 30_000 },
    );
    if (await ask.isVisible()) {
      await ask.getByRole("button", { name: /show map/i }).click();
    }
    await table.seeker.waitForTimeout(4000);
    await shoot(table.seeker, "07-map", "seeker");
    await open(table.seeker, /^game$/i);
    await holdConfirm(table.seeker.getByTestId("time-trap"));
    await table.seeker.locator("[data-testid=time-trap][data-state=triggered]")
      .waitFor();
    await shoot(table.seeker, "08-triggered", "seeker");
  });

  test("the Soothsayer and the Gilded Inquiry", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const table = await seekingTable(browser, {
      x_curse_soothsayer: 1,
      x_curse_gilded_inquiry: 1,
      curse_right_turn: 1,
    }, { expansion: true });
    await drawCards(table, [/soothsayer/i, /gilded/i, undefined]);
    await startCast(table.hider, /gilded/i);
    await next(table.hider);
    await next(table.hider);
    await shoot(table.hider, "10-gilded-pick", "hider");
    await castSheet(table.hider).getByTestId("cast-secret").getByRole("radio")
      .nth(2).check();
    await next(table.hider);
    await shoot(table.hider, "11-gilded-review", "hider");
    await castNow(table.hider);
    await startCast(table.hider, /soothsayer/i);
    await next(table.hider);
    await payByDiscard(table.hider, 1);
    await castNow(table.hider);
    await open(table.hider, /^game$/i);
    await table.hider.getByTestId("secrets-panel").waitFor();
    await shoot(table.hider, "12-secrets", "hider");
    await table.hider.getByTestId("secret-prediction").getByRole("button", {
      name: /predict/i,
    }).click();
    await table.hider.getByTestId("predict-sheet").waitFor();
    await shoot(table.hider, "13-predict", "hider");
    await table.hider.getByTestId("predict-sheet").getByRole("radio").first()
      .check();
    await holdConfirm(table.hider.getByTestId("lock-prediction"));
    await table.hider.getByTestId("prediction-text").waitFor();
    await shoot(table.hider, "14-predicted", "hider");
  });

  test("the Empty Mind and the Prophet", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const mind = await seekingTable(browser, EMPTY_MIND_DECK, {
      expansion: true,
    });
    await showHand(mind.hider);
    for (let i = 0; i < 9 && !await castSheet(mind.hider).isVisible(); i++) {
      await mind.ask(i);
      await keepPreferring(mind.hider, /empty mind/i);
      await castSheet(mind.hider).waitFor({ timeout: 3_000 }).catch(() => {});
    }
    await shoot(mind.hider, "20-cast-now", "hider");
    for (let step = 0; step < 4; step++) {
      if (
        await sheetOf(mind.hider).getByRole("button", { name: /cast curse/i })
          .isVisible()
      ) break;
      await next(mind.hider);
    }
    await castNow(mind.hider);
    const search = mind.hider.getByTestId("deck-obligation");
    await search.waitFor();
    for (let i = 0; i < 2; i++) {
      await pick(search.locator("button[aria-pressed]").nth(i));
    }
    await shoot(mind.hider, "21-search", "hider");

    const prophet = await seekingTable(browser, PROPHET_DECK, {
      expansion: true,
    });
    await drawUntil(prophet, "x_curse_prophet", /prophet/i, 3);
    await startCast(prophet.hider, /prophet/i);
    await next(prophet.hider);
    await payByDiscard(prophet.hider, 2);
    await castNow(prophet.hider);
    await prophet.hider.getByTestId("deck-obligation").waitFor();
    await shoot(prophet.hider, "22-reorder", "hider");
  });

  test("the percentage bonus in the score", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const table = await seekingTable(browser, {
      x_tb_pct_10: 1,
      tb_2_3_5: 1,
    }, { expansion: true });
    await drawCards(table, [/10%/]);
    await moveClock(clock, "PT10M", [table.hider, table.seeker]);
    await open(table.seeker, /^game$/i);
    await holdConfirm(table.seeker.getByTestId("claim-found"));
    await table.hider.getByTestId("found-sheet").waitFor();
    await table.hider.getByTestId("confirm-found").getByRole("button").click();
    await table.hider.getByTestId("run-summary").waitFor();
    await shoot(table.hider, "30-score", "hider", true);
  });
});
