// The expansion (SCR-17, 03 §5.8 to §5.10, 01 §5) against the local stack on
// the sim clock: Time Traps placed on a station, marked on the map and
// triggered by a claim; the Soothsayer's prediction, the Gilded Inquiry's
// secret question, the Empty Mind's picks and the Prophet's order; the Long
// Shot's guess; and the percentage bonuses in the score. The Trickster's lie
// is in `answering.spec.ts`. Questions are asked and answered by the api
// (`table.ask`); everything about the cards is on screen. Copy is draft, so
// the checks use roles, test ids and the content catalog's card names.
import { expect, test } from "@playwright/test";
import { sessionOf } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  answerWaitingQuestion,
  askFromCatalog,
  closeContexts,
  handOf,
  holdConfirm,
  moveClock,
  playUntilSeeking,
  seekingTable,
} from "../src/game-setup.ts";
import { HIDER, SEEKERS } from "../src/game-setup.ts";
import {
  drawUntil,
  EMPTY_MIND_DECK,
  keepPreferring,
  PROPHET_DECK,
  stationNamed,
} from "./expansion-steps.ts";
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
  hand,
  hold,
  nextOf,
  pick,
  playFirst,
  sheetOf,
  showHand,
  takeDraw,
} from "./hand-steps.ts";

const clock = new SimClockClient(e2eEnv().apiUrl);

// A move of the sim clock closes the sockets, and a page needs a moment to
// reconnect and catch up.
const WAIT = { timeout: 20_000 };

test.describe("the expansion", () => {
  // A table takes three sign-ins and a hiding period to set up.
  test.describe.configure({ timeout: 240_000 });
  test.afterEach(closeContexts);

  test("a Time Trap: placed on a station, marked on the map, grows, and the seekers trigger it", async ({ browser }) => {
    const table = await seekingTable(browser, {
      x_time_trap: 1,
      tb_2_3_5: 1,
    }, { expansion: true });
    await drawCards(table, [/time trap/i]);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "1");

    // The station is chosen from the map's list in the play sheet.
    await playFirst(table.hider);
    const sheet = sheetOf(table.hider);
    await expect(nextOf(table.hider)).toBeDisabled();
    await sheet.getByRole("radio", { name: stationNamed(table.station) })
      .check();
    await nextOf(table.hider).click();
    await hold(
      table.hider,
      sheet.getByRole("button", { name: /place time trap/i }),
    );
    await expect(hand(table.hider)).toHaveAttribute("data-count", "0");

    // Both sides see the trap in the Game tab and as a strip item.
    for (const page of [table.hider, table.seeker]) {
      await open(page, /^game$/i);
      await expect(page.getByTestId("time-traps")).toHaveAttribute(
        "data-count",
        "1",
        WAIT,
      );
      await expect(page.locator("li[data-kind=timeTraps]")).toBeVisible();
      await expect(page.getByTestId("time-trap")).toHaveAttribute(
        "data-state",
        "live",
      );
      await expect(page.getByTestId("time-trap")).toContainText(table.station);
    }

    // The station is marked on the map, for the seekers too.
    for (const page of [table.hider, table.seeker]) {
      await open(page, /^map$/i);
      await expect(page.getByTestId("game-map")).toHaveAttribute(
        "data-trapped",
        /\S/,
        { timeout: 30_000 },
      );
    }

    // It grows with the hider clock.
    await open(table.seeker, /^game$/i);
    const value = table.seeker.getByTestId("time-trap-value");
    const before = await value.textContent();
    await moveClock(clock, "PT30M", [table.hider, table.seeker]);
    await open(table.seeker, /^game$/i);
    await expect(async () => {
      expect(await value.textContent()).not.toBe(before);
    }).toPass();

    // The seekers say they passed through: it is triggered for both sides,
    // and the hider keeps its value as time.
    await holdConfirm(table.seeker.getByTestId("time-trap"));
    for (const page of [table.hider, table.seeker]) {
      await open(page, /^game$/i);
      await expect(page.getByTestId("time-trap")).toHaveAttribute(
        "data-state",
        "triggered",
        WAIT,
      );
      await expect(page.locator("li[data-kind=timeTraps]")).toHaveCount(0);
    }
  });

  test("the Soothsayer: a prediction is locked in secret and used up by the next question", async ({ browser }) => {
    const table = await seekingTable(browser, {
      x_curse_soothsayer: 1,
      curse_right_turn: 1,
    }, { expansion: true });
    await drawCards(table, [/soothsayer/i, undefined]);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "2");

    await startCast(table.hider, /soothsayer/i);
    await next(table.hider);
    await payByDiscard(table.hider, 1);
    await castNow(table.hider);

    // The prediction is the hider's alone.
    await open(table.seeker, /^game$/i);
    await expect(table.seeker.getByTestId("secrets-panel")).toHaveCount(0);
    await open(table.hider, /^game$/i);
    const secret = table.hider.getByTestId("secret-prediction");
    await expect(secret).toBeVisible(WAIT);
    await expect(table.hider.getByTestId("prediction-text")).toHaveCount(0);
    await secret.getByRole("button", { name: /predict/i }).click();
    const predict = table.hider.getByTestId("predict-sheet");
    await expect(predict).toBeVisible();
    // Locking needs a question.
    await expect(
      table.hider.getByTestId("lock-prediction").getByRole("button"),
    ).toHaveAttribute("aria-disabled", "true");
    await predict.getByRole("radio").first().check();
    await holdConfirm(table.hider.getByTestId("lock-prediction"));
    await expect(table.hider.getByTestId("prediction-text")).toBeVisible(WAIT);

    // The next question is judged against it and the prediction is spent.
    await table.ask(0);
    await expect(table.hider.getByTestId("prediction-text")).toHaveCount(
      0,
      WAIT,
    );
  });

  test("the Gilded Inquiry: the question is picked in secret when it is cast", async ({ browser }) => {
    const table = await seekingTable(browser, {
      x_curse_gilded_inquiry: 1,
    }, { expansion: true });
    await drawCards(table, [undefined]);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "1");

    await startCast(table.hider, /gilded/i);
    await next(table.hider);
    await next(table.hider);
    // The cast needs the question before it can go on.
    const params = castSheet(table.hider).getByTestId("cast-secret");
    await expect(params).toBeVisible();
    await expect(
      castSheet(table.hider).getByRole("button", { name: /^next(?! card)/i }),
    ).toBeDisabled();
    await params.getByRole("radio").nth(2).check();
    await next(table.hider);
    await castNow(table.hider);

    // It sits in the hider's secrets, and the seekers have no word of it.
    await open(table.hider, /^game$/i);
    await expect(table.hider.getByTestId("gilded-text")).toBeVisible(WAIT);
    await expect(table.hider.getByTestId("secret-gilded")).toBeVisible();
    await open(table.seeker, /^game$/i);
    await expect(table.seeker.getByTestId("secrets-panel")).toHaveCount(0);
  });

  test("the Empty Mind is cast when it is kept, and its picks come from the draw pile", async ({ browser }) => {
    const table = await seekingTable(browser, EMPTY_MIND_DECK, {
      expansion: true,
    });
    // The stack deals decks in the order a spec lists them, so the card is in
    // the first draw; keeping it casts it.
    await showHand(table.hider);
    const cast = castSheet(table.hider);
    for (let i = 0; i < 9 && !await cast.isVisible(); i++) {
      await table.ask(i);
      await keepPreferring(table.hider, /empty mind/i);
      await cast.waitFor({ timeout: 3_000 }).catch(() => {});
    }

    // It does not stay in the hand: its cast sheet opens by itself.
    await expect(cast).toBeVisible(WAIT);
    for (let step = 0; step < 4; step++) {
      if (
        await sheetOf(table.hider).getByRole("button", { name: /cast curse/i })
          .isVisible()
      ) break;
      await next(table.hider);
    }
    await castNow(table.hider);

    // The draw pile opens: three cards to take, and nothing else is done until.
    const kept = (await handOf(table.hiderApi, table.gameId)).length;
    const search = table.hider.getByTestId("deck-obligation");
    await expect(search).toHaveAttribute("data-kind", "search", WAIT);
    // Up to three cards, fewer if the pile is smaller: choose until it is met.
    const cards = search.locator("button[aria-pressed]");
    const confirm = table.hider.getByTestId("confirm-pick").getByRole("button");
    await expect(cards.first()).toBeVisible();
    for (let i = 0; i < 3; i++) {
      if (await confirm.getAttribute("aria-disabled") !== "true") break;
      await pick(cards.nth(i));
    }
    await holdConfirm(table.hider.getByTestId("confirm-pick"));
    await expect(search).toHaveCount(0, WAIT);
    // The picked cards joined the hand: either its count went up or, when the
    // earlier draws had filled it, the hand is over the limit and the sheet
    // that asks for a discard is open.
    await expect(async () => {
      if (await table.hider.getByTestId("forced-discard").isVisible()) return;
      await showHand(table.hider);
      expect(Number(await hand(table.hider).getAttribute("data-count")))
        .toBeGreaterThan(kept);
    }).toPass();
  });

  test("the Prophet: the top cards are put in a new order", async ({ browser }) => {
    const table = await seekingTable(browser, PROPHET_DECK, {
      expansion: true,
    });
    await drawUntil(table, "x_curse_prophet", /prophet/i, 3);

    await startCast(table.hider, /prophet/i);
    await next(table.hider);
    await payByDiscard(table.hider, 2);
    await castNow(table.hider);

    // The sheet holds the next question until the order is set.
    const order = table.hider.getByTestId("deck-obligation");
    await expect(order).toHaveAttribute("data-kind", "reorder", WAIT);
    const rows = order.getByTestId("order-row");
    await expect(rows.first()).toBeVisible();
    const first = await order.getByTestId("card-order").getAttribute(
      "data-order",
    );
    // A handle moves its card with the arrow keys.
    const handle = rows.nth(1).getByRole("button", { name: /^reorder/i });
    await handle.focus();
    await table.hider.keyboard.press("ArrowUp");
    await expect(order.getByTestId("card-order")).not.toHaveAttribute(
      "data-order",
      first!,
    );
    await holdConfirm(table.hider.getByTestId("confirm-order"));
    await expect(order).toHaveCount(0, WAIT);
  });

  test("a percentage bonus in the hand is a line of the score, a share of the base time", async ({ browser }) => {
    const table = await seekingTable(browser, {
      x_tb_pct_10: 1,
      tb_2_3_5: 1,
    }, { expansion: true });
    // Both cards are in the one draw; the percentage card says "10%".
    await drawCards(table, [/10%/]);
    await moveClock(clock, "PT10M", [table.hider, table.seeker]);

    // The seekers find the hider and the hider agrees.
    await open(table.seeker, /^game$/i);
    await holdConfirm(table.seeker.getByTestId("claim-found"));
    await expect(table.hider.getByTestId("found-sheet")).toBeVisible(WAIT);
    await table.hider.getByTestId("confirm-found").getByRole("button")
      .click();

    // The hider's breakdown has the percentage term and the card under it.
    const summary = table.hider.getByTestId("run-summary");
    await expect(summary).toBeVisible(WAIT);
    await expect(summary.locator("tr[data-term=handPct]")).toBeVisible();
    await expect(summary.locator("tr[data-term=handBonus]")).toBeVisible();
    // The card is listed under it with its share, though the hider's device
    // has already moved to the seekers' stream for the next run.
    await expect(summary.locator("tr[data-of=handPct]")).toContainText("10%");
  });

  test("the Long Shot: the seekers name a station before the window runs out", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
      game: { expansion: true, deck: { x_curse_long_shot: 1 } },
    });
    await askFromCatalog(seeker, "radar");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider);

    // The cast checks that the seekers are near the hider: both sides have
    // just reported where they are, a few hundred metres apart.
    for (
      const [page, email, at] of [
        [hider, game.hider.email, HIDER],
        [seeker, game.seeker.email, SEEKERS],
      ] as const
    ) {
      const session = await sessionOf(page.context(), e2eEnv(), email);
      await session.call("POST", `/v1/games/${game.gameId}/locations`, {
        batchSeq: 100,
        fixes: [{
          at: (await clock.now()).now,
          lat: at.latitude,
          lng: at.longitude,
          acc: at.accuracy,
          src: "fg",
        }],
      });
    }
    await startCast(hider, /long shot/i);
    await next(hider);
    await next(hider);
    await hold(
      hider,
      sheetOf(hider).getByRole("button", { name: /cast curse/i }),
    );
    // When the server cannot check where the seekers are, it asks the hider
    // to vouch for it: the details step comes back with the condition.
    await castSheet(hider).waitFor({ state: "hidden", timeout: 4_000 })
      .catch(() => {});
    if (await castSheet(hider).isVisible()) {
      await castSheet(hider).getByTestId("cast-params").getByRole("checkbox")
        .check();
      await next(hider);
      await castNow(hider);
    }

    // The seekers get the guess at once, over whatever tab they are on.
    const sheet = seeker.getByTestId("long-shot-sheet");
    await expect(sheet).toBeVisible(WAIT);
    await expect(
      seeker.getByTestId("guess-station").getByRole("button"),
    ).toHaveAttribute("aria-disabled", "true");
    await sheet.getByRole("radio").first().check();
    await holdConfirm(seeker.getByTestId("guess-station"));
    // Right or wrong, the server has judged it and the window is closed.
    await expect(sheet).toHaveCount(0, WAIT);
  });
});
