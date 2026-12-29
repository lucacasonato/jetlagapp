// The hider's hand (SCR-12, 03 §2.9.5, §5.7, §5.8) against the local stack on
// the sim clock: the draw-and-keep picker, the hand tray, the forced discard
// and every base powerup, Move and its window included. Each test starts a
// game whose deck holds only the cards it needs, so a draw shows what the test
// expects. The seekers ask and the hider answers by the api, as SCR-10 will
// have the screens do; everything the hider does with the cards is on screen.
// Copy is draft, so the checks use roles, test ids and the content catalog's
// card names, not wording.
import { expect, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { closeContexts, seekingTable, storedText } from "../src/game-setup.ts";
import {
  choose,
  declareOther,
  hand,
  hold,
  keepDraw,
  nextOf,
  open,
  playFirst,
  sheetOf,
  showHand,
  takeDraw,
} from "./hand-steps.ts";

const clock = new SimClockClient(e2eEnv().apiUrl);

test.describe("the hand", () => {
  // A table takes three sign-ins and a hiding period to set up.
  test.describe.configure({ timeout: 120_000 });
  test.afterEach(closeContexts);

  test("draw, keep, look at a card and discard it", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 25 });
    await showHand(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "0");

    await table.ask(0);
    // The draw blocks the game: two cards come, one stays.
    const picker = table.hider.getByTestId("draw-picker");
    await expect(picker).toBeVisible();
    await expect(picker.locator("button[aria-pressed]")).toHaveCount(2);
    // Nothing is kept until a card is chosen.
    await expect(picker.getByRole("button", { name: /^keep cards?/i }))
      .toBeDisabled();
    await keepDraw(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "1");

    // The seekers never hold the card, or the number of them.
    await expect(table.seeker.getByTestId("draw-picker")).toHaveCount(0);
    await expect(table.seeker.getByTestId("hand-panel")).toHaveCount(0);
    const kept = await storedText(table.seeker);
    expect(kept).not.toContain("DrawOfferCreated");
    expect(kept).not.toContain("tb_2_3_5");

    // A card can be read in full, and discarded after a confirmation.
    await hand(table.hider).getByRole("button", { name: /details/i }).click();
    const detail = table.hider.getByTestId("card-detail");
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: /discard/i }).click();
    const confirm = table.hider.getByRole("alertdialog");
    await confirm.getByRole("button", { name: /keep it/i }).click();
    await expect(hand(table.hider)).toHaveAttribute("data-count", "1");
    await detail.getByRole("button", { name: /discard/i }).click();
    await confirm.getByRole("button", { name: /^discard$/i }).click();
    await expect(hand(table.hider)).toHaveAttribute("data-count", "0");
  });

  test("a hand over the limit blocks until it is discarded", async ({ browser }) => {
    // A phone: the cards are a carousel.
    const table = await seekingTable(browser, { tb_2_3_5: 25 }, {
      context: { viewport: { width: 390, height: 844 } },
    });
    await showHand(table.hider);
    for (let i = 0; i < 7; i++) {
      await table.ask(i);
      await keepDraw(table.hider);
    }
    await expect(hand(table.hider)).toHaveAttribute("data-count", "7");
    const forced = table.hider.getByTestId("forced-discard");
    await expect(forced).toBeVisible();

    // It cannot be dismissed.
    await table.hider.keyboard.press("Escape");
    await expect(forced).toBeVisible();

    await forced.getByRole("button", { name: /discard/i }).first().click();
    await table.hider.getByRole("alertdialog").getByRole("button", {
      name: /^discard$/i,
    }).click();
    await expect(forced).toHaveCount(0);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "6");
  });

  test("Discard 1, Draw 2", async ({ browser }) => {
    const table = await seekingTable(browser, { discard1_draw2: 4 });
    await showHand(table.hider);
    for (let i = 0; i < 2; i++) {
      await table.ask(i);
      await keepDraw(table.hider);
    }
    await expect(hand(table.hider)).toHaveAttribute("data-count", "2");

    await playFirst(table.hider);
    // One other card has to go.
    await choose(table.hider, 1);
    await sheetOf(table.hider).getByRole("button", {
      name: /discard and draw/i,
    }).click();
    await takeDraw(table.hider);
    // Two went (the card and the one chosen), two came.
    await expect(hand(table.hider)).toHaveAttribute("data-count", "2");
  });

  test("Draw 1, Expand 1 raises the limit", async ({ browser }) => {
    const table = await seekingTable(browser, { draw1_expand1: 2 });
    await showHand(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-limit", "6");
    await table.ask(0);
    await keepDraw(table.hider);
    await playFirst(table.hider);
    await sheetOf(table.hider).getByRole("button", { name: /play card/i })
      .click();
    await takeDraw(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-limit", "7");
    await expect(hand(table.hider)).toHaveAttribute("data-count", "1");
  });

  test("Discard 2, Draw 3", async ({ browser }) => {
    const table = await seekingTable(browser, { discard2_draw3: 4 });
    await showHand(table.hider);
    for (let i = 0; i < 3; i++) {
      await table.ask(i);
      await keepDraw(table.hider);
    }
    await expect(hand(table.hider)).toHaveAttribute("data-count", "3");
    await playFirst(table.hider);
    // Not before two other cards are chosen.
    await expect(nextOf(table.hider)).toBeDisabled();
    await choose(table.hider, 2);
    await sheetOf(table.hider).getByRole("button", {
      name: /discard and draw/i,
    }).click();
    await takeDraw(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "3");
  });

  test("Move: the window, the station and the seekers frozen", async ({ browser }) => {
    const table = await seekingTable(browser, { move: 1 });
    await showHand(table.hider);
    await table.ask(0);
    await takeDraw(table.hider);
    await playFirst(table.hider);

    // Holding is the web's confirmation.
    await hold(
      table.hider,
      sheetOf(table.hider).getByRole("button", { name: /move now/i }),
    );

    // The window is in the Game tab, with the run. The hand went with it.
    await expect(table.hider.getByTestId("move-panel")).toBeVisible();
    await expect(table.hider.getByTestId("move-countdown")).toBeVisible();
    // The seekers are frozen and told where the hider was.
    await expect(table.seeker.getByTestId("move-panel")).toBeVisible();
    await expect(table.seeker.getByTestId("move-original")).toContainText(
      table.station,
    );

    // The Games tab's live card says the hider is moving, with the window's time.
    await table.hider.goto(e2eEnv().webUrl);
    await expect(table.hider.getByTestId("live-status")).toBeVisible();
    await expect(table.hider.getByTestId("live-move")).toBeVisible();
    await table.hider.goBack();
    await expect(table.hider.getByTestId("move-panel")).toBeVisible();

    const station = await declareOther(
      table.hider.getByTestId("move-panel"),
      table.station,
    );
    await expect(table.hider.getByTestId("move-declared")).toContainText(
      station,
    );
    expect(await table.seeker.locator("body").innerText()).not.toContain(
      station,
    );

    await showHand(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "0");

    // The window ends: the new station is the zone, and seeking goes on.
    await clock.advance("PT11M");
    await open(table.hider, /^game$/i);
    await expect(table.hider.getByTestId("seeking-panel")).toBeVisible();
    await expect(table.hider.getByTestId("zone-station")).toContainText(
      station,
    );
    await expect(table.seeker.getByTestId("move-panel")).toHaveCount(0);
    await expect(table.seeker.getByTestId("seeking-panel")).toBeVisible();
    expect(await table.seeker.locator("body").innerText()).not.toContain(
      station,
    );
  });

  test("Duplicate copies Move, and a window that ends without a station asks for one", async ({ browser }) => {
    const table = await seekingTable(browser, { duplicate: 1, move: 1 });
    await showHand(table.hider);
    await table.ask(0);
    await takeDraw(table.hider, /duplicate/i);
    await table.ask(1);
    await takeDraw(table.hider);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "2");

    await playFirst(table.hider);
    await choose(table.hider, 1);
    await sheetOf(table.hider).getByRole("button", { name: /play copy/i })
      .click();
    await expect(table.hider.getByTestId("move-panel")).toBeVisible();

    await clock.advance("PT11M");
    // No station was declared: the hider is blocked until one is.
    const sheet = table.hider.getByTestId("station-sheet");
    await expect(sheet).toBeVisible();
    await expect(table.seeker.getByTestId("confirming")).toBeVisible();
    const station = await declareOther(sheet, table.station);
    await expect(table.hider.getByTestId("station-sheet")).toHaveCount(0);
    await expect(table.hider.getByTestId("zone-station")).toContainText(
      station,
    );
    await expect(table.seeker.getByTestId("confirming")).toHaveCount(0);
  });

  test("Veto waits to be played from the answer sheet", async ({ browser }) => {
    const table = await seekingTable(browser, { veto: 4 });
    await showHand(table.hider);
    await table.ask(0);
    await keepDraw(table.hider);
    // A Veto is played from the answer sheet, so the hand says so.
    await expect(
      hand(table.hider).getByRole("button", { name: /^play/i }),
    ).toBeDisabled();
    // The seekers hold nothing of it.
    expect(await storedText(table.seeker)).not.toContain('"defId":"veto"');
  });
});
