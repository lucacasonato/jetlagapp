// The end of a run and of the game (SCR-07b, 03 §5.11 to §5.15) against the
// local stack on the sim clock: end game, a found claim that the other side
// disputes and then confirms, the run summary with its score, the planning
// break, the second run and the winner. Copy is draft, so the checks use
// roles, landmarks and test ids, not wording.
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  declareFirstStation,
  holdConfirm,
  moveClock,
  playUntilSeeking,
} from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

// A move of the sim clock closes the sockets (the server's heartbeat runs on
// it), and a page needs a moment to reconnect and catch up.
const WAIT = { timeout: 20_000 };

test.describe.configure({ timeout: 180_000 });

/** Both sides of a run have its summary open. */
async function expectSummary(...pages: Page[]): Promise<void> {
  for (const page of pages) {
    await expect(page.getByTestId("run-summary")).toBeVisible(WAIT);
  }
}

test.describe("the end of a run", () => {
  test.afterEach(closeContexts);

  test("end game, a disputed claim, a confirmed one, the summary and the next run", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser);

    // The end game and the found claim are the two ways out of seeking.
    await expect(hider.getByTestId("start-end-game")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("start-end-game")).toHaveCount(0);
    await expect(seeker.getByTestId("claim-found")).toBeVisible(WAIT);
    await expect(hider.getByTestId("claim-found")).toBeVisible(WAIT);

    // The hider starts the end game. The seekers are not told (R1).
    await moveClock(clock, "PT20M", [hider, seeker]);
    await hider.getByTestId("start-end-game").getByRole("button").click();
    await expect(hider.getByTestId("end-game-started")).toBeVisible(WAIT);
    await expect(hider.locator("[data-role=hider][data-phase=endGame]"))
      .toBeVisible(WAIT);
    await expect(seeker.locator("[data-role=seeker][data-phase=seeking]"))
      .toBeVisible(WAIT);
    await expect(seeker.getByTestId("end-game-started")).toHaveCount(0);
    await expect(hider.getByTestId("start-end-game")).toHaveCount(0);

    // The seekers say they found the hider. The hider has to answer.
    await holdConfirm(seeker.getByTestId("claim-found"));
    await expect(seeker.getByTestId("claim-waiting")).toBeVisible(WAIT);
    await expect(hider.getByTestId("found-sheet")).toBeVisible(WAIT);
    await expect(hider.getByTestId("found-sheet")).toHaveAttribute(
      "data-answering",
      "hider",
    );

    // Not yet: the claim goes away and the clock counts as never stopped.
    await hider.getByTestId("dispute-found").getByRole("button").click();
    await expect(hider.getByTestId("found-sheet")).toHaveCount(0);
    await expect(seeker.getByTestId("claim-waiting")).toHaveCount(0);
    await expect(seeker.getByTestId("found-disputed")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("claim-found")).toBeVisible(WAIT);

    // Five minutes later they do find the hider: 25 minutes of hiding time.
    await moveClock(clock, "PT5M", [hider, seeker]);
    await holdConfirm(seeker.getByTestId("claim-found"));
    await expect(hider.getByTestId("found-sheet")).toBeVisible(WAIT);
    await hider.getByTestId("confirm-found").getByRole("button").click();

    // Both sides land on the summary of run 1. The hider's side has the
    // whole breakdown. The seekers become the hider next, which starts their
    // stream over (05 §4.5), so their device has the server's total.
    await expectSummary(hider, seeker);
    await expect(hider.getByTestId("run-summary")).toHaveAttribute(
      "data-ending",
      "found",
    );
    await expect(hider.getByRole("table")).toContainText("25:00", WAIT);
    await expect(seeker.getByTestId("run-total-only")).toContainText(
      "25:00",
      WAIT,
    );

    // The next run: the planning break, and the other player hides next.
    await hider.getByTestId("run-continue").getByRole("button").click();
    await seeker.getByTestId("run-continue").getByRole("button").click();
    await expect(hider.getByTestId("next-run")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("next-run")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("planning-countdown")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("start-now")).toBeVisible(WAIT);
    await expect(hider.getByTestId("start-now")).toHaveCount(0);
    // The third tab follows the new roles.
    await expect(
      seeker.getByRole("navigation").getByRole("button", { name: /next run/i }),
    ).toBeVisible(WAIT);
    await expect(hider.getByTestId("next-run")).toContainText("25:00", WAIT);

    // The new hider starts the hiding period and the old one seeks.
    await holdConfirm(seeker.getByTestId("start-now"));
    await expect(seeker.getByTestId("hiding-panel")).toBeVisible(WAIT);
    await expect(hider.getByTestId("hiding-panel")).toBeVisible(WAIT);
    await expect(
      seeker.locator("[data-role=hider][data-phase=hidingPeriod]"),
    ).toBeVisible(WAIT);
    await declareFirstStation(seeker);
    await moveClock(clock, "PT30M", [hider, seeker]);
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible(WAIT);
    await moveClock(clock, "PT10M", [hider, seeker]);

    // This time the hider says they were found, and the seekers confirm.
    await holdConfirm(seeker.getByTestId("claim-found"));
    await expect(hider.getByTestId("found-sheet")).toHaveAttribute(
      "data-answering",
      "seeker",
    );
    await hider.getByTestId("confirm-found").getByRole("button").click();
    await expectSummary(hider, seeker);
    // Run 2 was hidden for ten minutes. The seekers (the first hider) see the
    // whole score once the run is revealed, not "so far".
    await expect(hider.getByRole("table")).toContainText("10:00", WAIT);
    await expect(hider.locator("[data-partial]")).toHaveCount(0);

    // The last run: the way on is the scoreboard, then the winner.
    await hider.getByTestId("run-continue").getByRole("button").click();
    await seeker.getByTestId("run-continue").getByRole("button").click();
    // Run 1 lasted 25 minutes and run 2 ten: the first hider's team wins.
    // The lobby names the teams Reds and Blues in the order the bots join.
    const winner = game.hider.teamId === game.players[0]!.teamId
      ? "Reds"
      : "Blues";
    for (const page of [hider, seeker]) {
      await expect(page.getByRole("dialog")).toContainText(winner, WAIT);
    }
    await hider.getByRole("dialog").getByRole("button").first().click();
    await expect(hider.getByTestId("standings")).toBeVisible(WAIT);
    // The winner screen and the scoreboard read the same standings.
    await expect(
      hider.getByTestId("standings").locator('[data-rank="1"]'),
    ).toContainText(winner, WAIT);
    await expect(hider.getByTestId("run-list").getByRole("button")).toHaveCount(
      2,
    );

    // The Game tab is the way out of the shell.
    await hider.getByTestId("exit-game").getByRole("button").click();
    await expect(hider).toHaveURL(`${env.webUrl}/`);
    await seeker.getByRole("dialog").getByRole("button").first().click();
    await expect(seeker.getByTestId("standings")).toBeVisible(WAIT);
  });

  test("a claim that nobody answers stands after two minutes", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser);
    await moveClock(clock, "PT12M", [hider, seeker]);
    await holdConfirm(hider.getByTestId("claim-found"));
    await expect(hider.getByTestId("claim-waiting")).toBeVisible(WAIT);
    await expect(seeker.getByTestId("found-sheet")).toBeVisible(WAIT);
    // The seekers do not answer. Two minutes of game time later it stands.
    // No reload: the pages are to land on the summary by themselves.
    await clock.advance("PT2M");
    await expectSummary(hider, seeker);
    await expect(hider.getByRole("table")).toContainText("12:00", WAIT);
  });
});
