// Pictures of corrections, disputes and the audit log for the design review
// (SCR-15): the Game tab row, the request sheet at each step, the Corrections
// screen with a request, a dispute and a decided request, and the audit log,
// at a phone and a desktop width, light and dark. Off unless `E2E_SHOTS_DIR`
// is set:
//
//   E2E_SHOTS_DIR=/tmp/scr15-shots/e2e pnpm e2e:web -- --project=chromium corrections-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  closeContexts,
  openQuestions,
  seekingTable,
  showTab,
} from "../src/game-setup.ts";

import { takeDraw } from "./hand-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];
const WAIT = { timeout: 20_000 };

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

const sheet = (page: Page) => page.getByTestId("correction-sheet");
const next = (page: Page) =>
  sheet(page).getByRole("button", { name: /^next/i });

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);
  test.afterEach(closeContexts);

  test("a disputed answer, settled", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const table = await seekingTable(browser, { tb_2_3_5: 1 });
    await table.ask(0);
    // The answer earned a draw, which the hider takes before anything else.
    await takeDraw(table.hider);

    await table.seeker.getByRole("navigation").getByRole("button", {
      name: /^game$/i,
    })
      .click();
    await expect(table.seeker.getByTestId("game-panel")).toBeVisible(WAIT);
    await table.seeker.getByTestId("corrections-row").scrollIntoViewIfNeeded();
    await shoot(table.seeker, "1-game-tab", "seeker");
    await table.seeker.getByTestId("corrections-row").getByRole("button")
      .click();
    await expect(table.seeker.getByTestId("corrections")).toBeVisible(WAIT);
    await shoot(table.seeker, "2-empty", "seeker");

    // The disputed answer.
    await openQuestions(table.seeker);
    await showTab(table.seeker, /history/i);
    await table.seeker.getByTestId("question-history").locator(
      "li[data-state=answered]",
    )
      .getByRole("button").first().click();
    await expect(table.seeker.getByTestId("question-detail")).toBeVisible();
    await shoot(table.seeker, "3-question", "seeker");
    await table.seeker.getByRole("button", { name: /^dispute this answer/i })
      .click();
    const dispute = table.seeker.getByTestId("dispute");
    await expect(dispute).toHaveAttribute("data-status", "open", WAIT);
    await shoot(table.seeker, "4-dispute", "seeker");

    // The request, step by step.
    await dispute.getByRole("button", { name: /^propose a fix/i }).click();
    await expect(sheet(table.seeker)).toBeVisible();
    await shoot(table.seeker, "5-details", "seeker");
    await sheet(table.seeker).getByRole("group", { name: /new answer/i })
      .getByRole("radio").first().check();
    await sheet(table.seeker).getByRole("checkbox", {
      name: /location data was wrong/i,
    })
      .check();
    await shoot(table.seeker, "6-details-filled", "seeker");
    await next(table.seeker).click();
    await sheet(table.seeker).getByLabel(/reason/i).fill(
      "The seekers were across the river.",
    );
    await shoot(table.seeker, "7-reason", "seeker");
    await sheet(table.seeker).getByRole("button", { name: /^send request/i })
      .click();
    await expect(sheet(table.seeker)).toBeHidden();

    // The hider's side: the row says one waits, the request can be approved.
    await table.hider.getByRole("navigation").getByRole("button", {
      name: /^game$/i,
    })
      .click();
    await expect(table.hider.getByTestId("corrections-row")).toContainText(
      /1/,
      WAIT,
    );
    await table.hider.getByTestId("corrections-row").scrollIntoViewIfNeeded();
    await shoot(table.hider, "8-game-tab", "hider");
    await table.hider.getByTestId("corrections-row").getByRole("button")
      .click();
    const proposed = table.hider.locator(
      "[data-testid=correction][data-status=proposed]",
    );
    await expect(proposed).toHaveCount(1, WAIT);
    await shoot(table.hider, "9-request", "hider");
    await proposed.getByRole("button", { name: /^approve/i }).click();
    await expect(
      table.hider.locator("[data-testid=correction][data-status=applied]"),
    )
      .toHaveCount(1, WAIT);
    await shoot(table.hider, "10-decided", "hider");

    await table.hider.getByTestId("audit-link").getByRole("button").click();
    await expect(table.hider.getByTestId("audit-log")).toBeVisible(WAIT);
    await shoot(table.hider, "11-audit", "hider");
    await table.seeker.getByTestId("audit-link").getByRole("button").click();
    await expect(table.seeker.getByTestId("audit-log")).toBeVisible(WAIT);
    await shoot(table.seeker, "12-audit", "seeker");
  });
});
