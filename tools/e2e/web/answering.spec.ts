// Answering questions (SCR-11, 03 §5.6, §9.4) against the local stack on the
// sim clock. A seeker asks from the Questions tab; the hider answers on the
// question's page: the computed answer, an asserted one, Curse of the
// Trickster's lie, a photo (as it is, and with details hidden), the Veto and
// Randomize cards, and an answer sent without a connection. The seekers' side
// is checked after each. Copy is draft, so the checks use roles, landmarks
// and test ids, not wording.
import { type Browser, expect, type Page, test } from "@playwright/test";
import { gameView, sendIntent, sessionOf } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import {
  answerWaitingQuestion,
  askFromCatalog,
  closeContexts,
  handOf,
  HIDER,
  lastQuestionId,
  openQuestionPage,
  openQuestions,
  playUntilSeeking,
  type Position,
  SEEKERS,
  showTab,
  storedText,
} from "../src/game-setup.ts";
import { drag, pixelsOf, testPicture } from "../src/photo.ts";
import { hand, showHand, takeDraw } from "./hand-steps.ts";

/** A 1 by 1 picture. The app cuts it to size and hashes what it makes of it. */
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Where the redaction spec draws, as shares of the picture. */
const BOX = { from: [0.55, 0.1], to: [0.92, 0.4] } as const;
const STROKE: readonly (readonly [number, number])[] = [
  [0.1, 0.78],
  [0.2, 0.78],
  [0.3, 0.78],
  [0.45, 0.78],
];
/** Pixel centres of stripes (8 px wide) as shares of a 1200 by 800 picture. */
const stripe = (n: number, y: number): [number, number] => [
  (n * 8 + 4) / 1200,
  y,
];
const STROKE_SAMPLES = [20, 21, 30, 31, 40, 41, 50, 51].map((n) =>
  stripe(n, 0.78)
);
const STRIPE_SAMPLES = [20, 21, 30, 31, 40, 41].map((n) => stripe(n, 0.92));

/** Presses a button that asks twice: the first press asks, the second confirms. */
async function pressTwice(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("button", { name }).first().click();
  await page.getByRole("button", { name }).first().click();
}

/**
 * A seeker asks, the hider's phone reports a position taken after the
 * question, as a phone that moves does, and the hider opens the question.
 */
async function askAndOpen(
  seeker: Page,
  hider: Page,
  category: Parameters<typeof askFromCatalog>[1],
  at: Position = HIDER,
): Promise<void> {
  await askFromCatalog(seeker, category);
  await hider.context().setGeolocation(at);
  await openQuestionPage(hider);
  if (at.accuracy > 50) return;
  // The page's idea of the server's time can trail the sim clock for a
  // moment after it jumped, and a fix from before the question is no fix. A
  // phone reports again; so does this one, until the page takes it.
  const panel = hider.getByTestId("answer-panel");
  await expect(async () => {
    await hider.context().setGeolocation(at);
    await expect(panel).not.toHaveAttribute("data-mode", "asserted", {
      timeout: 1500,
    });
  }).toPass({ timeout: 30_000 });
}

/** The hider's team sends the answer of the pending question from the page. */
async function sendComputed(hider: Page): Promise<void> {
  const panel = hider.getByTestId("answer-panel");
  await expect(panel).toHaveAttribute("data-status", "ready");
  await pressTwice(hider, /^send: /i);
}

test.describe("answering questions", () => {
  // A page left open keeps reconnecting while the sim clock jumps.
  test.afterEach(closeContexts);
  test("the computed answer: review, send, and the seekers see it", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askAndOpen(seeker, hider, "radar");

    // The answer is worked out on this phone from the hider's position and
    // the pinned map. It is the only one that can be sent.
    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-mode", "computed");
    await expect(panel).toHaveAttribute("data-status", "ready");
    await expect(hider.getByTestId("answer-reason")).toHaveCount(0);

    // The seekers' page for the same question holds no answer sheet, and the
    // phone holds no computation.
    await openQuestionPage(seeker);
    const theirs = seeker.getByTestId("question-detail");
    await expect(theirs).toHaveAttribute("data-viewer", "seeker");
    await expect(theirs).toHaveAttribute("data-state", "pending");
    await expect(seeker.getByTestId("answer-panel")).toHaveCount(0);

    await sendComputed(hider);
    // Delivered: the page says when, and the card has the answer.
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    await expect(hider.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "answered",
    );
    await expect(hider.getByTestId("answer-panel")).toHaveCount(0);
    // The answer earned cards: the draw picker opens on the hider's page.
    await takeDraw(hider);

    await expect(theirs).toHaveAttribute("data-state", "answered");
    // The seekers see where the answer came from, never the hider's fix.
    await expect(theirs).toContainText(/computed from/i);
    const stored = await storedText(seeker);
    expect(stored).not.toContain("AnswerComputed");
    expect(stored).not.toContain("QuestionAnswerProvenance");
    void game;
  });

  test("an answer without a usable location is asserted, and says so", async ({ browser }) => {
    // A fix 500 m wide is no fix to answer from (R11).
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: { ...HIDER, accuracy: 500 },
    });
    await askAndOpen(seeker, hider, "radar", { ...HIDER, accuracy: 500 });
    await openQuestionPage(seeker);

    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-mode", "asserted");
    // Nothing can be sent as computed. The hider names the answer instead.
    const actions = hider.getByTestId("answer-actions");
    await expect(actions.getByRole("button", { name: /^send: /i })).toHaveCount(
      0,
    );
    await expect(hider.getByTestId("answer-reason")).toBeVisible();
    await actions.getByRole("button", { name: /^no$/i }).click();

    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    const theirs = seeker.getByTestId("question-detail");
    await expect(theirs).toHaveAttribute("data-state", "answered");
    // Seekers are told that the answer could not be checked.
    await expect(theirs).toContainText(/asserted/i);
  });

  test("Curse of the Trickster: the lie is the hider's alone", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
      game: {
        expansion: true,
        deck: { x_curse_trickster: 1, curse_right_turn: 1 },
      },
    });
    const session = await sessionOf(
      hider.context(),
      e2eEnv(),
      game.hider.email,
    );
    // Two answered questions put the curse and a second curse in the hand.
    await askFromCatalog(seeker, "radar");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider, /trickster/i);
    await askFromCatalog(seeker, "matching");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider);
    // The deck is spent: the second question draws its one card directly.
    const hand = await handOf(session, game.gameId);
    const trickster = hand.find((c) => c.defId === "x_curse_trickster")!;
    const spare = hand.find((c) => c.defId === "curse_right_turn")!;
    await sendIntent(session, game.gameId, "CastCurse", {
      cardId: trickster.id,
      discard: { cardIds: [spare.id] },
    });

    // The next question is in the window.
    await askAndOpen(seeker, hider, "radar");
    await openQuestionPage(seeker);
    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-mode", "trickster");
    await expect(panel).toHaveAttribute("data-status", "ready");
    // The lie is offered open, under the computed answer, and only to the hider.
    const actions = hider.getByTestId("answer-actions");
    await actions.getByRole("button", { name: /^(yes|no)$/i }).first().click();
    await actions.getByRole("button", { name: /send the false answer/i })
      .click();
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    // The hider's own card says the lie was used.
    await expect(hider.getByTestId("question-detail")).toContainText(
      /trickster used/i,
    );

    // Seekers see the marker every answer in the window has, and nothing that
    // tells a lie from the truth.
    const theirs = seeker.getByTestId("question-detail");
    await expect(theirs).toHaveAttribute("data-state", "answered");
    await expect(theirs).toContainText(/trickster active/i);
    await expect(theirs).not.toContainText(/trickster used/i);
  });

  test("a photo answer: the hash first, the answer next, the picture after", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askAndOpen(seeker, hider, "photo");
    await openQuestionPage(seeker);

    const capture = hider.getByTestId("photo-capture");
    await expect(capture).toBeVisible();
    // The camera and the library, and no send before a picture is chosen.
    await expect(capture.getByRole("button", { name: /take photo/i }))
      .toBeVisible();
    await capture.locator("input[type=file]").first().setInputFiles({
      name: "answer.png",
      mimeType: "image/png",
      buffer: PICTURE,
    });
    // The picture opens in the redactor. Send waits for the rule's tick, and
    // with nothing hidden it sends the picture as it is.
    const editor = hider.getByTestId("photo-redactor");
    await expect(editor).toHaveAttribute("data-ready", "true");
    const send = editor.getByRole("button", { name: /^send photo/i });
    await expect(send).toBeDisabled();
    await editor.getByRole("checkbox").check();
    await expect(send).toBeEnabled();
    await send.click();
    await expect(editor).toHaveCount(0);

    // The answer counts once the intent is in. The hider sees the picture go
    // up, and the seekers see it arrive.
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    await expect(hider.getByTestId("photo-answer")).toBeVisible();
    const theirs = seeker.getByTestId("question-detail");
    await expect(theirs).toHaveAttribute("data-state", "answered");
    await expect(seeker.getByTestId("photo-answer")).toBeVisible();

    // The file belongs to the game now: the seeker may read its record, which
    // was not so before the answer, and nobody else's file can be an answer.
    const env = e2eEnv();
    const seekerSession = await sessionOf(
      seeker.context(),
      env,
      game.seeker.email,
    );
    const hiderSession = await sessionOf(
      hider.context(),
      env,
      game.hider.email,
    );
    const answered = (await gameView(seekerSession, game.gameId)).streams
      .flatMap((s) => s.items).find((item) => item.type === "QuestionAnswered");
    const mediaId = (answered?.data["answer"] as { mediaIds: string[] })
      .mediaIds[0]!;
    const record = await seekerSession.call<{ gameId: string; status: string }>(
      "GET",
      `/v1/media/${mediaId}`,
    );
    expect(record.gameId).toBe(game.gameId);
    const questionId = await lastQuestionId(hiderSession, game.gameId);
    await expect(
      sendIntent(hiderSession, game.gameId, "SendAnswer", {
        questionId,
        how: "human",
        answer: {
          kind: "photo",
          mediaIds: ["med_00000000-0000-0000-0000-000000000000"],
        },
      }),
    ).rejects.toThrow();
  });

  test("a photo answer with details hidden: the marks are in the uploaded pixels", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askAndOpen(seeker, hider, "photo");
    await openQuestionPage(seeker);

    await hider.getByTestId("photo-capture").locator("input[type=file]")
      .first().setInputFiles({
        name: "sign.png",
        mimeType: "image/png",
        buffer: await testPicture(hider),
      });
    const editor = hider.getByTestId("photo-redactor");
    await expect(editor).toHaveAttribute("data-ready", "true");
    // The reminder shows the first time in the run.
    const reminder = editor.getByTestId("redact-reminder");
    await expect(reminder).toBeVisible();

    // A box over the sign, and the pixelate brush across the stripes. The
    // reminder stays while drawing, so the picture does not move under the
    // mouse.
    const picture = editor.getByRole("img");
    await editor.getByRole("button", { name: /^box$/i }).click();
    await expect(editor.getByRole("button", { name: /^box$/i }))
      .toHaveAttribute("aria-pressed", "true");
    await drag(hider, picture, [BOX.from, BOX.to]);
    await expect(editor).toHaveAttribute("data-marks", "1");
    await editor.getByRole("button", { name: /^pixelate$/i }).click();
    await drag(hider, picture, STROKE);
    await expect(editor).toHaveAttribute("data-marks", "2");
    // Undo takes back the stroke; it is drawn again.
    await editor.getByRole("button", { name: /^undo$/i }).click();
    await expect(editor).toHaveAttribute("data-marks", "1");
    await drag(hider, picture, STROKE);
    await expect(editor).toHaveAttribute("data-marks", "2");
    // Dismissed, it goes; the marks stay where they were drawn.
    await reminder.getByRole("button", { name: /dismiss/i }).click();

    await expect(reminder).toHaveCount(0);

    await editor.getByRole("checkbox").check();
    await editor.getByRole("button", { name: /^send photo$/i }).click();
    await expect(editor).toHaveCount(0);
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();

    // The file the hider's device uploaded, as its owner reads it back: the
    // sign is black, the stripes under the stroke are one colour per cell,
    // the rest is as it was, and nothing but the picture is in the file.
    await expect(seeker.getByTestId("photo-answer")).toBeVisible();
    const env = e2eEnv();
    const seekerSession = await sessionOf(
      seeker.context(),
      env,
      game.seeker.email,
    );
    const hiderSession = await sessionOf(
      hider.context(),
      env,
      game.hider.email,
    );
    const answered = (await gameView(seekerSession, game.gameId)).streams
      .flatMap((s) => s.items).find((item) => item.type === "QuestionAnswered");
    const mediaId = (answered?.data["answer"] as { mediaIds: string[] })
      .mediaIds[0]!;
    let url: string | undefined;
    await expect(async () => {
      const view = await hiderSession.call<
        { download: { url: string } | null }
      >(
        "GET",
        `/v1/media/${mediaId}`,
      );
      url = view.download?.url;
      expect(url).toBeDefined();
    }).toPass({ timeout: 30_000 });
    const file = await hider.context().request.get(url!);
    expect(file.ok()).toBe(true);

    const bytes = await file.body();
    expect(bytes.includes("Exif")).toBe(false);
    expect(bytes.includes("GPS")).toBe(false);
    const read = await pixelsOf(seeker, bytes, [
      // Inside the box.
      [0.7, 0.24],
      [0.62, 0.18],
      [0.86, 0.32],
      // Sky, outside every mark.
      [0.2, 0.15],
      // Along the stroke: neighbouring stripes, 8 px apart.
      ...STROKE_SAMPLES,
      // Stripes below the stroke, untouched.
      ...STRIPE_SAMPLES,
    ]);
    const [box1, box2, box3, sky, ...rest] = read;
    for (const [r, g, b] of [box1!, box2!, box3!]) {
      expect(Math.max(r, g, b)).toBeLessThan(40);
    }
    expect(sky![2]).toBeGreaterThan(180);
    const stroke = rest.slice(0, STROKE_SAMPLES.length).map((p) => p[0]);
    const stripes = rest.slice(STROKE_SAMPLES.length).map((p) => p[0]);
    // Stripes alternate black and white; the stroke made them grey.
    expect(Math.max(...stripes)).toBeGreaterThan(200);
    expect(Math.min(...stripes)).toBeLessThan(50);
    expect(
      stroke.every((value) => value > 70 && value < 190),
      `stroke samples ${JSON.stringify(stroke)}`,
    ).toBe(true);
  });

  /** A table whose hider holds one card of `card`, earned by one answer. */

  async function tableWith(browser: Browser, card: "veto" | "randomize") {
    const table = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
      game: { deck: { [card]: 1 } },
    });
    await askFromCatalog(table.seeker, "radar");
    await answerWaitingQuestion(table.hider, table.game);
    await takeDraw(table.hider);
    return table;
  }

  test("Veto is played from the Hand and the answer sheet", async ({ browser }) => {
    const { hider, seeker } = await tableWith(browser, "veto");
    await askAndOpen(seeker, hider, "measuring");
    // The Hand tab sends the hider to the question to play a card there.
    await showHand(hider);
    await hand(hider).getByRole("button", { name: /^play$/i }).first().click();
    await expect(hider.getByTestId("question-detail")).toBeVisible();
    const cards = hider.getByTestId("answer-cards");
    await expect(cards.getByRole("button", { name: /randomize/i }))
      .toHaveCount(0);
    const dialog = hider.getByRole("alertdialog").or(hider.getByRole("dialog"));
    await cards.getByRole("button", { name: /veto.*in hand/i }).click();
    await dialog.getByRole("button", { name: /^keep the question$/i }).click();
    await expect(hider.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "pending",
    );
    await cards.getByRole("button", { name: /veto.*in hand/i }).click();
    await dialog.getByRole("button", { name: /^veto$/i }).click();
    await expect(hider.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "vetoed",
    );
    await expect(hider.getByTestId("answer-panel")).toHaveCount(0);
    // The seekers have no answer, only the veto in their history.
    await openQuestions(seeker);
    await showTab(seeker, /history/i);
    await expect(
      seeker.getByTestId("question-history").locator("li[data-state=vetoed]"),
    ).toHaveCount(1);
  });

  test("Randomize replaces the question with another of its category", async ({ browser }) => {
    const { hider, seeker } = await tableWith(browser, "randomize");
    await askAndOpen(seeker, hider, "matching");
    await hider.getByTestId("answer-cards").getByRole("button", {
      name: /randomize.*in hand/i,
    }).click();
    await hider.getByRole("alertdialog").or(hider.getByRole("dialog"))
      .getByRole("button", { name: /^randomize$/i }).click();
    await expect(hider.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "randomized",
    );
    await expect(
      hider.getByRole("button", { name: /go to the new question/i }).first(),
    ).toBeVisible();
    // The seekers have the replacement, waiting, and the original is struck.
    await openQuestions(seeker);
    await showTab(seeker, /history/i);
    const history = seeker.getByTestId("question-history");
    await expect(history.locator("li[data-state=randomized]")).toHaveCount(1);
    await expect(history.locator("li[data-state=pending]")).toHaveCount(1);
  });

  test("an answer sent offline says it is not delivered, and arrives later", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askAndOpen(seeker, hider, "radar");
    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-status", "ready");

    // The connection goes. The answer is worked out on the phone and waits.
    await hider.context().setOffline(true);
    await pressTwice(hider, /^send: /i);

    // Not delivered, said everywhere: the sheet, with the deadline and a way
    // to try now, and the strip.
    await expect(panel).toHaveAttribute("data-status", "queued", {
      timeout: 15_000,
    });
    await expect(
      hider.getByTestId("answer-actions").getByRole("button", {
        name: /retry now/i,
      }),
    ).toBeVisible();
    await expect(panel.getByRole("alert")).toBeVisible();
    // The strip says so on the other screens.
    await hider.getByRole("navigation").getByRole("button", { name: /map/i })
      .click();
    await expect(hider.locator("li[data-kind=question][data-undelivered]"))
      .toBeVisible();
    await openQuestionPage(hider);
    // The seekers know nothing of it: their card still waits.
    await openQuestionPage(seeker);
    await expect(seeker.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "pending",
    );

    // The connection comes back and the answer goes out.
    await hider.context().setOffline(false);
    await expect(hider.getByTestId("answer-receipt")).toBeVisible({
      timeout: 30_000,
    });

    await expect(seeker.getByTestId("question-detail")).toHaveAttribute(
      "data-state",
      "answered",
    );
    void game;
  });

  test("a question opened from the Feed keeps the Feed selected, and back returns to it", async ({ browser }) => {
    const { hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askFromCatalog(seeker, "radar");

    const bar = hider.getByRole("navigation");
    const tab = (name: RegExp) => bar.getByRole("button", { name });
    await tab(/feed/i).click();
    const feed = hider.getByTestId("feed-tab");
    await expect(feed).toBeVisible();
    await expect(tab(/feed/i)).toHaveAttribute("aria-current", "page");

    await feed.locator("article[data-category=radar]").first().click();
    await expect(hider.getByTestId("question-detail")).toBeVisible();
    // The question is a page over the Feed, not the Hand tab.
    await expect(tab(/feed/i)).toHaveAttribute("aria-current", "page");
    await expect(tab(/hand/i)).not.toHaveAttribute("aria-current", "page");

    await hider.goBack();
    await expect(feed).toBeVisible();
    await expect(hider.getByTestId("question-detail")).toBeHidden();
    await expect(tab(/feed/i)).toHaveAttribute("aria-current", "page");
  });
});
