// Pictures of the hand for the design review (SCR-12): the picker, the hand,
// a card in full, the forced discard, a play sheet and the Move window, in the
// three looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-12-shots pnpm e2e:web -- --project=chromium hand-shots.spec.ts
import { mkdirSync } from "node:fs";
import { type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { closeContexts, seekingTable } from "../src/game-setup.ts";
import {
  choose,
  hold,
  keepDraw,
  playFirst,
  sheetOf,
  showHand,
  slide,
  takeDraw,
} from "./hand-steps.ts";

const clock = new SimClockClient(e2eEnv().apiUrl);
const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const context = (look: Look) => {
  const userAgent = LOOKS[look];
  return {
    deviceScaleFactor: 2,
    ...(userAgent === undefined ? {} : { userAgent, hasTouch: true }),
  };
};

async function shoot(
  page: Page,
  look: Look,
  state: string,
  who = "hider",
): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({
        width,
        height: width === 390 ? 844 : 800,
      });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(500);
      await page.screenshot({
        path: `${dir}/${state}-${who}-${look}-${width}-${scheme}.png`,
      });
    }
  }
}

/** A deck with every kind of card, so a hand is a mix. */
const MIXED = {
  tb_2_3_5: 4,
  tb_4_6_10: 3,
  tb_8_12_20: 2,
  veto: 2,
  randomize: 1,
  discard1_draw2: 2,
  draw1_expand1: 1,
  curse_zoologist: 1,
  curse_jammed_door: 1,
};

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(360_000);
  test.afterEach(closeContexts);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: the draw, the hand and the forced discard`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const table = await seekingTable(browser, MIXED, {
        context: context(look),
      });
      const { hider } = table;
      await showHand(hider);
      await shoot(hider, look, "1-hand-empty");

      await table.ask(0);
      await hider.getByTestId("draw-picker").waitFor();
      await shoot(hider, look, "2-picker");
      await hider.getByTestId("draw-picker").locator("button[aria-pressed]")
        .first().click();
      await shoot(hider, look, "3-picker-chosen");
      await keepDraw(hider);

      for (let i = 1; i < 5; i++) {
        await table.ask(i);
        await takeDraw(hider);
      }
      await shoot(hider, look, "4-hand");

      await hider.getByTestId("hand-panel").getByRole("button", {
        name: /details/i,
      }).first().click();
      await hider.getByTestId("card-detail").waitFor();
      await shoot(hider, look, "5-detail");
      await hider.keyboard.press("Escape");
      await hider.getByTestId("card-detail").waitFor({ state: "detached" });

      // Seven cards are one over the limit.
      for (let i = 5; i < 7; i++) {
        await table.ask(i);
        await takeDraw(hider);
      }
      await hider.getByTestId("forced-discard").waitFor();
      await shoot(hider, look, "6-forced-discard");
      await hider.getByTestId("forced-discard").getByRole("button", {
        name: /discard/i,
      }).first().click();
      await hider.getByRole("alertdialog").waitFor();
      await shoot(hider, look, "7-discard-confirm");
    });

    test(`${look}: playing Discard 1, Draw 2`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const table = await seekingTable(browser, { discard1_draw2: 4 }, {
        context: context(look),
      });
      const { hider } = table;
      await showHand(hider);
      for (let i = 0; i < 2; i++) {
        await table.ask(i);
        await keepDraw(hider);
      }
      await shoot(hider, look, "8-hand-powerups");
      await playFirst(hider);
      await shoot(hider, look, "9-play-choose");
      await choose(hider, 1);
      await shoot(hider, look, "10-play-confirm");
      await sheetOf(hider).getByRole("button", { name: /discard and draw/i })
        .click();
      await hider.getByTestId("draw-reveal").waitFor();
      await shoot(hider, look, "11-reveal");
    });

    test(`${look}: playing Move`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const table = await seekingTable(browser, { move: 1 }, {
        context: context(look),
      });
      const { hider, seeker } = table;
      await showHand(hider);
      await table.ask(0);
      await takeDraw(hider);
      await playFirst(hider);
      await shoot(hider, look, "12-move-confirm");
      const move = sheetOf(hider).getByRole("button", { name: /move now/i });
      // The web asks for a hold, the phone looks for a swipe.
      if (look === "web") await hold(hider, move);
      else await slide(hider, move);
      await hider.getByTestId("move-panel").waitFor();
      await seeker.getByTestId("move-panel").waitFor();
      await shoot(hider, look, "13-move-hider");
      await shoot(seeker, look, "13-move-seeker", "seeker");
      await clock.advance("PT11M");
      await hider.getByTestId("station-sheet").waitFor();
      await shoot(hider, look, "14-move-over");
    });
  }
});
