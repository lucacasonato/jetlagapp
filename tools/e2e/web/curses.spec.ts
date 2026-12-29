// Curses (SCR-13, 03 §2.9.6, §2.9.7, §5.9, §5.10) against the local stack on
// the sim clock: the hider casts from the hand, the seekers see the card, the
// strip and the sheet that blocks them, and clear it. Each test starts a game
// whose deck holds only the cards it needs. Questions are asked and answered
// by the api (`table.ask`); everything about the curses is on screen. Copy is
// draft, so the checks use roles, test ids and the catalog's card names.
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { closeContexts, moveClock, seekingTable } from "../src/game-setup.ts";
import {
  addPhoto,
  askRefusal,
  castNow,
  castSheet,
  claimClear,
  CURSE,
  curseSheet,
  drawCards,
  enterRoll,
  handling,
  next,
  open,
  openCurse,
  passTime,
  payByDiscard,
  startCast,
  stripCurse,
} from "./curses-steps.ts";
import { hand } from "./hand-steps.ts";

const clock = new SimClockClient(e2eEnv().apiUrl);

async function handCount(page: Page, count: number): Promise<void> {
  await open(page, /hand/i);
  await expect(hand(page)).toHaveAttribute("data-count", String(count));
}

test.describe("curses", () => {
  // A table takes three sign-ins and a hiding period to set up.
  test.describe.configure({ timeout: 180_000 });
  test.afterEach(closeContexts);

  test("a timed curse paid by a discard runs for its duration and ends", async ({ browser }) => {
    const table = await seekingTable(browser, {
      curse_right_turn: 1,
      tb_2_3_5: 1,
    });
    await drawCards(table, [CURSE.rightTurn, undefined]);
    await expect(hand(table.hider)).toHaveAttribute("data-count", "2");

    await startCast(table.hider);
    await expect(castSheet(table.hider)).toBeVisible();
    // The card is in front; paying is one other card.
    await next(table.hider);
    await payByDiscard(table.hider, 1);
    await castNow(table.hider);

    // The hider's hand lost both: the curse and the card that paid.
    await handCount(table.hider, 0);
    await expect(table.hider.getByTestId("cast-notice")).toBeVisible();

    // The seekers see the card, the strip item and its countdown.
    await expect(stripCurse(table.seeker)).toBeVisible();
    await expect(stripCurse(table.seeker)).toContainText(/\d+:\d\d/);
    await open(table.seeker, /feed/i);
    await expect(table.seeker.locator("section[data-kind=curse]"))
      .toBeVisible();
    // It does not block, so the seekers' sheet is not there.
    await expect(curseSheet(table.seeker)).toHaveCount(0);

    // The duration passes on the sim clock: the curse is over for both.
    await moveClock(clock, "PT41M", [table.hider, table.seeker]);
    await expect(stripCurse(table.seeker)).toHaveCount(0);
    await expect(stripCurse(table.hider)).toHaveCount(0);
  });

  test("a curse that blocks: evidence, the lock, a claim, a dispute and a verdict", async ({ browser }) => {
    const table = await seekingTable(browser, {
      curse_luxury_car: 1,
      curse_right_turn: 1,
    });
    await drawCards(table, [CURSE.luxuryCar, undefined]);
    await handCount(table.hider, 2);

    await startCast(table.hider, CURSE.luxuryCar);
    await next(table.hider);
    // The cost is a photo and what the car is.
    const sheet = castSheet(table.hider);
    await addPhoto(table.hider, sheet);
    await next(table.hider);
    await sheet.getByTestId("cast-params").getByRole("textbox").fill(
      "Audi A6, 2019",
    );
    await next(table.hider);
    await castNow(table.hider);

    // The lock: the other curse in the hand cannot be cast now.
    await handCount(table.hider, 1);
    await expect(
      hand(table.hider).getByRole("button", { name: /^cast/i }).first(),
    ).toBeDisabled();

    // The seekers' sheet blocks them, and the server refuses a question.
    await expect(curseSheet(table.seeker)).toBeVisible();
    expect(await askRefusal(table)).toContain("error.curse_gate_open");

    // They send a photo and mark it cleared; the hider disputes.
    const panel = handling(curseSheet(table.seeker));
    await addPhoto(table.seeker, panel);
    await claimClear(panel);
    const detail = await openCurse(table.hider);
    await expect(detail.getByTestId("curse-review")).toBeVisible();
    await detail.getByRole("button", { name: /dispute/i }).click();
    await expect(detail.getByTestId("curse-review")).toHaveCount(0);

    // Still blocked; the seekers try again and the hider agrees.
    await expect(handling(curseSheet(table.seeker))).toBeVisible();
    const again = handling(curseSheet(table.seeker));
    await addPhoto(table.seeker, again);
    await claimClear(again);
    await expect(detail.getByTestId("curse-review")).toBeVisible();
    await detail.getByRole("button", { name: /looks good/i }).click();

    await expect(curseSheet(table.seeker)).toHaveCount(0);
    expect(await askRefusal(table)).toBeUndefined();
  });

  test("a claim the hider leaves alone stands by itself", async ({ browser }) => {
    const table = await seekingTable(browser, { curse_luxury_car: 1 });
    await drawCards(table, [undefined]);
    await startCast(table.hider);
    await next(table.hider);
    const sheet = castSheet(table.hider);
    await addPhoto(table.hider, sheet);
    await next(table.hider);
    await sheet.getByTestId("cast-params").getByRole("textbox").fill(
      "Audi A6, 2019",
    );
    await next(table.hider);
    await castNow(table.hider);

    const panel = handling(curseSheet(table.seeker));
    await addPhoto(table.seeker, panel);
    await claimClear(panel);
    await expect(curseSheet(table.seeker).getByTestId("curse-handling"))
      .toContainText(/\S/);

    // The claim clock runs out on the sim clock.
    await passTime(clock, "PT30S", 5, [table.hider, table.seeker]);
    await expect(curseSheet(table.seeker)).toHaveCount(0);
    expect(await askRefusal(table)).toBeUndefined();
  });

  test("a cost die: a face with no effect spends the card and tells nobody", async ({ browser }) => {
    const table = await seekingTable(browser, { curse_gamblers_feet: 1 });
    await drawCards(table, [undefined]);
    await handCount(table.hider, 1);
    await startCast(table.hider);
    await next(table.hider);
    // A 2 is no effect.
    await enterRoll(table.hider, 2);
    await next(table.hider);
    await castNow(table.hider);
    await handCount(table.hider, 0);
    await expect(table.hider.getByTestId("cast-notice")).toBeVisible();
    await expect(stripCurse(table.seeker)).toHaveCount(0);
    await open(table.seeker, /feed/i);
    await expect(table.seeker.locator("section[data-kind=curse]")).toHaveCount(
      0,
    );
  });

  test("a cost die: a face that counts casts the curse", async ({ browser }) => {
    const table = await seekingTable(browser, { curse_gamblers_feet: 1 });
    await drawCards(table, [undefined]);
    await startCast(table.hider);
    await next(table.hider);
    await enterRoll(table.hider, 1);
    await next(table.hider);
    await castNow(table.hider);
    await handCount(table.hider, 0);
    await expect(stripCurse(table.seeker)).toHaveCount(1);
  });

  test("a cost with a clock starts first and the evidence follows", async ({ browser }) => {
    const table = await seekingTable(browser, { curse_labyrinth: 1 });
    await drawCards(table, [undefined]);
    await startCast(table.hider);
    await next(table.hider);
    const sheet = castSheet(table.hider);
    // Nothing to add until the clock is started.
    await sheet.getByRole("button", { name: /^start$/i }).click();
    await addPhoto(table.hider, sheet);
    await next(table.hider);
    await castNow(table.hider);
    await expect(curseSheet(table.seeker)).toBeVisible();
  });

  test("a cost that must cast at once comes back after a reload, and the seekers declare the next question", async ({ browser }) => {
    const table = await seekingTable(browser, { curse_ransom_note: 1 });
    await drawCards(table, [undefined]);
    await startCast(table.hider);
    await next(table.hider);
    await castSheet(table.hider).getByRole("button", { name: /^start$/i })
      .click();
    await expect(
      castSheet(table.hider).getByRole("button", {
        name: /choose from library/i,
      }),
    ).toBeVisible();

    // The sheet is on whatever tab the hider is on, and survives a reload.
    await table.hider.reload();
    await expect(castSheet(table.hider)).toBeVisible();
    await addPhoto(table.hider, castSheet(table.hider));
    await next(table.hider);
    await castNow(table.hider);

    // The next question has to carry the photo: declared in the sheet.
    const panel = handling(curseSheet(table.seeker));
    expect(await askRefusal(table)).toContain("error.curse_constraint_unmet");
    await addPhoto(table.seeker, panel);
    await panel.getByRole("button", { name: /declare it done/i }).click();
    await expect(curseSheet(table.seeker)).toHaveCount(0);
    expect(await askRefusal(table)).toBeUndefined();
  });

  test("Spotty Memory owes a roll before the next question", async ({ browser }) => {
    const table = await seekingTable(browser, {
      curse_spotty_memory: 1,
      tb_2_3_5: 1,
    });
    await drawCards(table, [CURSE.spottyMemory, undefined]);
    await startCast(table.hider);
    await next(table.hider);
    await payByDiscard(table.hider, 1);
    await castNow(table.hider);

    expect(await askRefusal(table)).toContain("error.curse_roll_due");
    const detail = await openCurse(table.seeker);
    await detail.getByRole("button", { name: /roll for me/i }).click();
    await expect(detail.getByTestId("curse-handling")).toContainText(
      /disabled/i,
    );
  });
});
