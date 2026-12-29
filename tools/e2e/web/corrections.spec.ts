// Corrections, disputes and the audit log (SCR-15, 03 §5.13) against the local
// stack on the sim clock: one side asks for a correction, the other approves
// or turns it down, a disputed answer is settled by a correction, the host
// overrides a request nobody answered, and the audit log shows what happened.
// Questions are asked and answered by the api (`table.ask`); everything about
// corrections is on screen. Copy is draft, so the checks use roles, test ids
// and the words of the catalog's labels, kept loose.
import { expect, type Locator, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  holdConfirm,
  moveClock,
  openQuestions,
  seekingTable,
  showTab,
} from "../src/game-setup.ts";

import { takeDraw } from "./hand-steps.ts";

const clock = new SimClockClient(e2eEnv().apiUrl);

// A table takes two sign-ins and a hiding period to set up.
test.describe.configure({ timeout: 180_000 });
test.afterEach(closeContexts);

const WAIT = { timeout: 20_000 };

/** The Game tab, then its Corrections row. */
async function openCorrections(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^game$/i })
    .click();
  await expect(page.getByTestId("game-panel")).toBeVisible(WAIT);
  await page.getByTestId("corrections-row").getByRole("button").click();
  await expect(page.getByTestId("corrections")).toBeVisible(WAIT);
}

const sheet = (page: Page) => page.getByTestId("correction-sheet");
const next = (page: Page) =>
  sheet(page).getByRole("button", { name: /^next/i });
const requests = (page: Page, status: string) =>
  page.locator(`[data-testid=correction][data-status=${status}]`);

/** Asks to add time to the run's hider clock, from the Corrections screen. */
async function askForTime(page: Page, reason: string): Promise<void> {
  await page.getByTestId("propose-correction").getByRole("button").click();
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole("radio", { name: /adjust the hider/i }).check();
  await next(page).click();
  await sheet(page).getByRole("radio", { name: /run 1/i }).check();
  await next(page).click();
  await sheet(page).getByLabel(/reason/i).fill(reason);
  await sheet(page).getByRole("button", { name: /^send request/i }).click();
  await expect(sheet(page)).toBeHidden();
}

/** The audit log of the Corrections screen's last row. */
async function openAudit(page: Page): Promise<Locator> {
  await page.getByTestId("audit-link").getByRole("button").click();
  const log = page.getByTestId("audit-log");
  await expect(log).toBeVisible(WAIT);
  return log;
}

test.describe("corrections", () => {
  test("the seekers ask for time, the hider approves it, and the log shows it", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await openCorrections(table.seeker);
    await expect(table.seeker.getByText(/no corrections/i)).toBeVisible();
    await askForTime(table.seeker, "The pause reached the server late.");

    // The request waits, and the other side is told on the Game tab.
    await expect(requests(table.seeker, "proposed")).toHaveCount(1, WAIT);
    await expect(
      requests(table.seeker, "proposed").getByRole("button", {
        name: /^approve/i,
      }),
    ).toHaveCount(0);
    await table.hider.getByRole("navigation").getByRole("button", {
      name: /^game$/i,
    }).click();
    // A request that waits comes first on the Game tab, and in the strip.
    await expect(table.hider.getByTestId("corrections-waiting")).toBeVisible(
      WAIT,
    );
    await expect(table.hider.locator("li[data-kind=correction]")).toHaveCount(
      1,
    );
    await openCorrections(table.hider);
    await expect(table.hider.getByTestId("corrections")).toHaveAttribute(
      "data-waiting",
      "1",
    );
    await expect(requests(table.hider, "proposed")).toContainText(
      "The pause reached the server late.",
    );

    // Approved: applied for both sides, with no host override badge.
    await requests(table.hider, "proposed").getByRole("button", {
      name: /^approve/i,
    }).click();
    await expect(requests(table.hider, "applied")).toHaveCount(1, WAIT);
    await expect(requests(table.seeker, "applied")).toHaveCount(1, WAIT);
    await expect(requests(table.seeker, "applied")).not.toContainText(
      /host override/i,
    );

    // The feed has a system line, and the log has the three events.
    const log = await openAudit(table.seeker);
    for (
      const type of [
        "CorrectionProposed",
        "CorrectionApproved",
        "CorrectionApplied",
      ]
    ) {
      await expect(log.locator(`[data-testid=audit-entry][data-type=${type}]`))
        .toHaveCount(1, WAIT);
    }
    await expect(
      log.locator("[data-testid=audit-entry][data-type=CorrectionProposed]"),
    ).toContainText("The pause reached the server late.");
    await table.hider.getByRole("navigation").getByRole("button", {
      name: /feed/i,
    }).click();
    await expect(table.hider.getByText(/a correction was applied/i))
      .toBeVisible(
        WAIT,
      );
  });

  test("the other side can turn a request down", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await openCorrections(table.seeker);
    await askForTime(table.seeker, "Nobody paused. Fix it anyway.");
    await openCorrections(table.hider);
    await expect(requests(table.hider, "proposed")).toHaveCount(1, WAIT);
    await requests(table.hider, "proposed").getByRole("button", {
      name: /^reject/i,
    }).click();
    await expect(requests(table.hider, "rejected")).toHaveCount(1, WAIT);
    await expect(requests(table.seeker, "rejected")).toHaveCount(1, WAIT);
    // Nothing left to decide, and nothing silently edited: the request stays.
    await expect(requests(table.seeker, "proposed")).toHaveCount(0);
  });

  test("a request can be withdrawn by the one who made it", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await openCorrections(table.seeker);
    await askForTime(table.seeker, "Wrong run, never mind.");
    await expect(requests(table.seeker, "proposed")).toHaveCount(1, WAIT);
    await requests(table.seeker, "proposed").getByRole("button", {
      name: /^withdraw/i,
    }).click();
    await expect(requests(table.seeker, "rejected")).toHaveCount(1, WAIT);
  });
});

/** The seeker opens the answered question from the history. */
async function openAnswered(seeker: Page): Promise<void> {
  await openQuestions(seeker);
  await showTab(seeker, /history/i);
  const answered = seeker.getByTestId("question-history").locator(
    "li[data-state=answered]",
  );
  await expect(answered).toHaveCount(1, WAIT);
  await answered.getByRole("button").first().click();
  await expect(seeker.getByTestId("question-detail")).toBeVisible();
}

test.describe("disputes", () => {
  test("a disputed answer is settled by a correction both sides agree to", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await table.ask(0);
    // The answer earned a draw, which the hider takes before anything else.
    await takeDraw(table.hider);

    // The seekers say the answer is wrong. That decides nothing by itself.
    await openAnswered(table.seeker);
    await table.seeker.getByRole("button", { name: /^dispute this answer/i })
      .click();
    await expect(table.seeker.getByTestId("corrections")).toBeVisible(WAIT);
    const dispute = table.seeker.getByTestId("dispute");
    await expect(dispute).toHaveAttribute("data-status", "open", WAIT);
    await openCorrections(table.hider);
    await expect(table.hider.getByTestId("dispute")).toHaveAttribute(
      "data-status",
      "open",
      WAIT,
    );

    // It leads to a request with the question already chosen. The answer was
    // computed, so the location data has to be what was wrong.
    await dispute.getByRole("button", { name: /^propose a fix/i })
      .click();
    await expect(sheet(table.seeker)).toBeVisible();
    await expect(sheet(table.seeker)).toHaveAttribute("data-step", "details");
    await expect(sheet(table.seeker).getByRole("radio", { checked: true }))
      .toHaveCount(1);
    await sheet(table.seeker).getByRole("group", { name: /new answer/i })
      .getByRole("radio").first().check();
    await expect(next(table.seeker)).toHaveAttribute("aria-disabled", "true");
    await sheet(table.seeker).getByRole("checkbox", {
      name: /location data was wrong/i,
    }).check();
    await next(table.seeker).click();
    await sheet(table.seeker).getByLabel(/reason/i).fill(
      "The seekers were across the river.",
    );
    await sheet(table.seeker).getByRole("button", { name: /^send request/i })
      .click();
    await expect(sheet(table.seeker)).toBeHidden();

    // The hider agrees: applied, and the dispute is overturned for both.
    await expect(requests(table.hider, "proposed")).toHaveCount(1, WAIT);
    await expect(requests(table.hider, "proposed")).toContainText(
      /settles a dispute/i,
    );
    await requests(table.hider, "proposed").getByRole("button", {
      name: /^approve/i,
    }).click();
    await expect(requests(table.hider, "applied")).toHaveCount(1, WAIT);
    for (const page of [table.hider, table.seeker]) {
      await expect(page.getByTestId("dispute")).toHaveAttribute(
        "data-status",
        "overturned",
        WAIT,
      );
    }

    // The hider team's log keeps the replaced answer, marked. The seekers get
    // no log positions for a live run, so they cannot match it.
    const log = await openAudit(table.hider);
    await expect(
      log.locator("[data-testid=audit-entry][data-type=QuestionAnswered]"),
    ).toHaveAttribute("data-superseded", "true", WAIT);
    await expect(
      log.locator("[data-testid=audit-entry][data-type=DisputeOpened]"),
    )
      .toHaveCount(1);
    await expect(
      log.locator("[data-testid=audit-entry][data-type=DisputeResolved]"),
    )
      .toHaveCount(1);
  });

  test("a dispute can be withdrawn by whoever opened it", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await table.ask(0);
    // The answer earned a draw, which the hider takes before anything else.
    await takeDraw(table.hider);
    await openAnswered(table.seeker);
    await table.seeker.getByRole("button", { name: /^dispute this answer/i })
      .click();
    const dispute = table.seeker.getByTestId("dispute");
    await expect(dispute).toHaveAttribute("data-status", "open", WAIT);

    // The hider cannot withdraw what the seekers opened.
    await openCorrections(table.hider);
    const theirs = table.hider.getByTestId("dispute");
    await expect(theirs).toHaveAttribute("data-status", "open", WAIT);
    await expect(theirs.getByRole("button", { name: /^withdraw/i }))
      .toHaveCount(0);

    await dispute.getByRole("button", { name: /^withdraw/i }).click();
    await expect(dispute).toHaveAttribute("data-status", "withdrawn", WAIT);
    await expect(theirs).toHaveAttribute("data-status", "withdrawn", WAIT);
  });
});

test.describe("the host's override", () => {
  test("five minutes on, the host decides a request nobody answered", async ({ browser }) => {
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await openCorrections(table.seeker);
    await openCorrections(table.hider);
    await askForTime(table.seeker, "The hider is not answering.");
    await expect(requests(table.hider, "proposed")).toHaveCount(1, WAIT);

    // Too early: no override yet, on either page.
    for (const page of [table.seeker, table.hider]) {
      await expect(page.getByTestId("correction-override")).toHaveCount(0);
    }

    // Five minutes pass on the sim clock. The pages reload on the same screen.
    await moveClock(clock, "PT6M", [table.seeker, table.hider]);
    for (const page of [table.seeker, table.hider]) {
      await expect(page.getByTestId("corrections")).toBeVisible(WAIT);
    }
    const host =
      (await table.seeker.getByTestId("correction-override").count()) > 0
        ? table.seeker
        : table.hider;
    const override = host.getByTestId("correction-override");
    await expect(override).toBeVisible(WAIT);
    await holdConfirm(override);

    // Applied by the host, and both sides see the badge.
    for (const page of [table.seeker, table.hider]) {
      await expect(requests(page, "applied")).toHaveCount(1, WAIT);
      await expect(requests(page, "applied")).toContainText(/host override/i);
    }
  });
});
