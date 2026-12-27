// Asking questions and the history (SCR-10, 03 §5.3–5.5, §6.5) against the
// local stack on the sim clock. A seeker asks a radar question and a
// two-phase thermometer from a browser position; the hider's team answers
// through the api, as the answer sheet will (SCR-11). Copy is draft, so the
// checks use roles, landmarks and test ids, not wording.
import { expect, type Page, test } from "@playwright/test";
import {
  answerWaitingQuestion,
  closeContexts,
  playUntilSeeking,
  type Position,
  SEEKERS,
  showTab,
} from "../src/game-setup.ts";

/** About 1.3 km east of `SEEKERS`. */
const FAR: Position = { ...SEEKERS, longitude: SEEKERS.longitude + 0.0165 };

async function openQuestions(seeker: Page): Promise<void> {
  await seeker.getByRole("navigation").getByRole("button", {
    name: /questions/i,
  }).click();
  await expect(seeker.getByTestId("questions-tab")).toBeVisible();
}

test.describe("asking questions", () => {
  // A page left open keeps reconnecting while the sim clock jumps.
  test.afterEach(closeContexts);
  test("a radar question: the catalog, the sheet, the answer", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openQuestions(seeker);

    // The catalog lists the size's questions with their cost, and tentacles
    // are not used in a small game.
    const catalog = seeker.getByTestId("question-catalog");
    await expect(catalog.getByRole("button", { name: /radar/i }).first())
      .toBeVisible();
    await expect(catalog.getByRole("button", { name: /tentacle/i }))
      .toHaveCount(0);
    await catalog.getByRole("button", { name: /radar/i }).first().click();
    await catalog.locator("li[data-category=radar]").first().getByRole(
      "button",
      { name: /^ask$/i },
    ).click();

    // The sheet holds the question, the position it is asked from and the cost.
    const sheet = seeker.getByTestId("ask-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("location-note")).toHaveAttribute(
      "data-state",
      "fix",
    );
    await expect(sheet).toHaveAttribute("data-state", "valid");
    await sheet.getByRole("button", { name: /^ask$/i }).click();

    // The question is asked: the sheet is gone and the history has it, waiting.
    await expect(seeker.getByTestId("ask-sheet")).toBeHidden();
    await showTab(seeker, /history/i);
    const history = seeker.getByTestId("question-history");
    await expect(history.locator("li[data-category=radar]")).toHaveCount(
      1,
    );
    await expect(history.locator("li[data-state=pending]")).toHaveCount(
      1,
    );

    // One question at a time: every question says why it cannot be asked.
    await showTab(seeker, /^ask$/i);
    await expect(seeker.getByTestId("questions-gate")).toBeVisible();
    await expect(
      catalog.locator("li[data-category=radar]").first().getByRole(
        "button",
        { name: /^ask\b/i },
      ),
    ).toBeDisabled();

    // The seeker holds no computed answer before the hider sends one.
    const stored = await seeker.evaluate(async () => {
      const databases = await indexedDB.databases();
      const parts: string[] = [];
      for (const info of databases) {
        if (info.name === undefined) continue;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open(info.name!);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        for (const name of Array.from(db.objectStoreNames)) {
          const rows = await new Promise<unknown[]>((resolve, reject) => {
            const request = db.transaction(name).objectStore(name).getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          parts.push(JSON.stringify(rows));
        }
        db.close();
      }
      return parts.join("\n");
    });
    expect(stored).not.toContain("AnswerComputed");

    // The hider answers. The seeker's history shows it, from the server's
    // computation, and the next question can be asked.
    await answerWaitingQuestion(hider, game);
    await showTab(seeker, /history/i);
    await expect(history.locator("li[data-state=answered]")).toHaveCount(
      1,
    );
    await showTab(seeker, /^ask$/i);
    await expect(seeker.getByTestId("questions-gate")).toHaveCount(0);
    // Asking the same question again costs more.
    await expect(
      catalog.locator("li[data-category=radar]").first(),
    ).toContainText("2");
  });

  test("a thermometer: start, too short, travel, finish", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
    });
    await openQuestions(seeker);
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /thermometer/i }).first().click();
    await catalog.locator("li[data-category=thermometer]").first()
      .getByRole("button", { name: /^ask$/i }).click();

    // The first phase starts it, and says so.
    const sheet = seeker.getByTestId("ask-sheet");
    await expect(sheet).toHaveAttribute("data-state", "valid");
    await sheet.getByRole("button", { name: /start thermometer/i }).click();
    await expect(seeker.getByTestId("ask-sheet")).toBeHidden();

    // It is not a pending question: the card tracks the distance, and the
    // question cannot be finished before it is far enough.
    const card = seeker.getByTestId("thermometer");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("finish-thermometer").getByRole("button"))
      .toBeDisabled();
    await expect(
      seeker.getByTestId("question-history").or(
        seeker.getByTestId("questions-tab"),
      ),
    ).toBeVisible();

    // The seekers travel far enough.
    await seeker.context().setGeolocation(FAR);
    await expect(card).toHaveAttribute("data-ready", "true");
    await card.getByTestId("finish-thermometer").getByRole("button").click();

    // Asking ended the travel phase; the question waits for the hider.
    await expect(seeker.getByTestId("thermometer")).toHaveCount(0);
    await showTab(seeker, /history/i);
    await expect(
      seeker.getByTestId("question-history").locator(
        "li[data-category=thermometer][data-state=pending]",
      ),
    ).toHaveCount(1);

    await answerWaitingQuestion(hider, game);
    await expect(
      seeker.getByTestId("question-history").locator(
        "li[data-category=thermometer][data-state=answered]",
      ),
    ).toHaveCount(1);
  });

  test("a thermometer can be cancelled for free", async ({ browser }) => {
    const { seeker } = await playUntilSeeking(browser, { position: SEEKERS });
    await openQuestions(seeker);
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /thermometer/i }).first().click();
    await catalog.locator("li[data-category=thermometer]").first()
      .getByRole("button", { name: /^ask$/i }).click();
    await seeker.getByTestId("ask-sheet").getByRole("button", {
      name: /start thermometer/i,
    }).click();
    const card = seeker.getByTestId("thermometer");
    await expect(card).toBeVisible();
    await card.getByTestId("thermometer-toggle").getByRole("button").click();
    await card.getByTestId("cancel-thermometer").getByRole("button").click();
    await expect(card).toHaveCount(0);
    await showTab(seeker, /history/i);
    await expect(
      seeker.getByTestId("question-history").locator("article"),
    ).toHaveCount(0);
  });

  test("a seeker whose location is off is told, and cannot ask", async ({ browser, browserName }) => {
    // Headless Firefox leaves a missing permission as an open prompt.
    test.skip(browserName === "firefox", "no permission error in Firefox");
    const { seeker } = await playUntilSeeking(browser);
    await openQuestions(seeker);
    const catalog = seeker.getByTestId("question-catalog");
    await catalog.getByRole("button", { name: /radar/i }).first().click();
    await catalog.locator("li[data-category=radar]").first().getByRole(
      "button",
      { name: /^ask$/i },
    ).click();
    const sheet = seeker.getByTestId("ask-sheet");
    await expect(sheet.getByTestId("location-note")).toHaveAttribute(
      "data-state",
      "denied",
    );
    await expect(sheet).toHaveAttribute("data-state", "draft");
    await expect(sheet.getByRole("button", { name: /^ask\b/i })).toBeDisabled();
  });
});
