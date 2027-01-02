// Pictures of what the questions rule out, for the design review: a 500 m
// radar answered "no" on the seeker's and the hider's map and on the
// question's page, and the ask sheet's preview before it was asked, at a
// phone and a desktop width, light and dark. Off unless `E2E_SHOTS_DIR` is
// set:
//
//   E2E_SHOTS_DIR=/tmp/exclusion-shots pnpm e2e:web -- --project=chromium exclusion-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import {
  closeContexts,
  holdSendAnswer,
  openQuestionPage,
  openQuestions,
  playUntilSeeking,
  showTab,
} from "../src/game-setup.ts";
import { takeDraw } from "./hand-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];

/** Where the simulator keeps its position for a tab (`simulated-location.ts`). */
const STORAGE_KEY = "jetlag.simulatedLocation";
const SEEKERS_AT = { lat: 43.7396, lon: 7.4276 };
/** 1 km north of the seekers: outside a 500 m radar. */
const HIDER_AT = { lat: 43.7396 + 1000 / 111_195, lon: 7.4276 };

test.afterEach(closeContexts);

async function simulate(
  page: Page,
  at: { lat: number; lon: number },
): Promise<void> {
  await page.evaluate(
    ([key, value]) => sessionStorage.setItem(key!, value!),
    [STORAGE_KEY, JSON.stringify(at)],
  );
  await page.reload();
}

/** Draws the map where it waits to be asked for (WebGL on the CPU). */
async function draw(page: Page): Promise<void> {
  const ask = page.getByTestId("map-on-demand");
  if (await ask.isVisible()) {
    await ask.getByRole("button", { name: /show map/i }).click();
  }
}

async function shoot(page: Page, name: string, testId?: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await draw(page);
      if (testId !== undefined) {
        await page.getByTestId(testId).first().scrollIntoViewIfNeeded();
      }
      await page.waitForTimeout(500);
      await expect(
        page.locator("[data-map-state][data-settled=true]").first(),
      ).toBeVisible({ timeout: 15_000 }).catch(() => undefined);
      await expect(page.locator("[data-tiles]").first()).toHaveAttribute(
        "data-tiles",
        "idle",
        { timeout: 15_000 },
      ).catch(() => undefined);
      await page.waitForTimeout(1000);
      await page.screenshot({ path: `${dir}/${name}-${width}-${scheme}.png` });
    }
  }
}

async function showMap(page: Page): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: /^map$/i })
    .click();
  await draw(page);
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  test("a 500 m radar answered no", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const { hider, seeker } = await playUntilSeeking(browser);
    let uploads = 0;
    hider.on("response", (response) => {
      if (response.url().includes("/locations") && response.ok()) uploads++;
    });
    await simulate(seeker, SEEKERS_AT);
    await simulate(hider, HIDER_AT);
    await expect.poll(() => uploads).toBeGreaterThanOrEqual(2);

    await openQuestions(seeker);
    await showTab(seeker, /^ask$/i);
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /radar/i }).first().click();
    await catalog.locator(`li[data-question="radar.r1"]`).getByRole("button", {
      name: /^ask$/i,
    }).click();
    const sheet = seeker.getByTestId("ask-sheet");
    await expect(sheet).toHaveAttribute("data-state", "valid");
    await expect(sheet.getByTestId("ask-preview").first()).toBeVisible();
    await shoot(seeker, "preview-seeker", "ask-preview");
    await seeker.setViewportSize({ width: 390, height: 844 });
    await sheet.getByRole("button", { name: /^ask$/i }).click();
    await expect(sheet).toBeHidden();

    await openQuestionPage(hider);
    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-status", "ready");
    // Answering draws cards, in a sheet over the page, once the server says.
    const draw = hider.locator(
      "[data-testid=draw-picker],[data-testid=draw-reveal]",
    );
    await expect(async () => {
      if (await hider.getByRole("button", { name: /^send: /i }).isVisible()) {
        await holdSendAnswer(hider);
      }
      await expect(draw).toBeVisible({ timeout: 10_000 });
    }).toPass({ timeout: 60_000 });
    await takeDraw(hider);
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    await expect(hider.getByTestId("question-map")).toHaveAttribute(
      "data-mode",
      "result",
    );
    await shoot(hider, "question-hider", "question-map");
    await showMap(hider);
    await expect(hider.getByTestId("game-map")).toHaveAttribute(
      "data-questions",
      "1",
    );
    await shoot(hider, "map-hider");

    await showMap(seeker);
    // The answer has reached the seeker and the engine applied it.
    await expect(seeker.getByTestId("game-map")).toHaveAttribute(
      "data-applied",
      "1",
      { timeout: 30_000 },
    );
    await shoot(seeker, "map-seeker");
    await openQuestions(seeker);
    await showTab(seeker, /history/i);
    await seeker.getByTestId("question-history").locator(
      "li[data-state=answered]",
    ).first().getByRole("button").first().click();
    await expect(seeker.getByTestId("question-map")).toHaveAttribute(
      "data-mode",
      "result",
    );
    await shoot(seeker, "question-seeker", "question-map");
  });
});
