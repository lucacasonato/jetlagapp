// Pictures of the question page for the design review (SCR-11): the hider's
// answer sheet in each mode and state, the confirmation of a card, the photo
// capture, an answer that is not delivered, and the seekers' side, in the three
// looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-11-shots pnpm e2e:web -- --project=chromium answering-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { sendIntent, sessionOf } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import {
  answerWaitingQuestion,
  askFromCatalog,
  closeContexts,
  handOf,
  HIDER,
  openQuestionPage,
  playUntilSeeking,
  SEEKERS,
} from "../src/game-setup.ts";
import { takeDraw } from "./hand-steps.ts";

const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function shoot(page: Page, look: Look, state: string): Promise<void> {
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${dir}/${state}-${look}-${width}-${scheme}.png`,
      });
    }
  }
}

/** The hider reports a position taken after the question, until the page uses it. */
async function settle(hider: Page): Promise<void> {
  const panel = hider.getByTestId("answer-panel");
  await expect(async () => {
    await hider.context().setGeolocation(HIDER);
    await expect(panel).toHaveAttribute("data-mode", /computed|trickster/, {
      timeout: 1500,
    });
    await expect(panel).toHaveAttribute("data-status", "ready", {
      timeout: 1500,
    });
  }).toPass({ timeout: 30_000 });
}

test.describe("pictures", () => {
  // A page left open keeps reconnecting while the sim clock jumps.
  test.afterEach(closeContexts);
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.setTimeout(300_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    const userAgent = LOOKS[look];
    const device = userAgent === undefined
      ? {}
      : { look: { userAgent, deviceScaleFactor: 2 } };

    test(`${look}: the computed answer, not delivered, delivered, and the seekers`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const { hider, seeker } = await playUntilSeeking(browser, {
        position: SEEKERS,
        hiderPosition: HIDER,
        ...device,
      });
      await askFromCatalog(seeker, "measuring");
      await hider.context().setGeolocation(HIDER);
      await openQuestionPage(hider);
      await settle(hider);
      await shoot(hider, look, "hider-computed");
      await openQuestionPage(seeker);
      await shoot(seeker, look, "seeker-pending");

      // Sent without a connection.
      await hider.context().setOffline(true);
      await hider.getByRole("button", { name: /^send: /i }).first().click();
      await hider.getByRole("button", { name: /^send: /i }).first().click();
      await expect(hider.getByTestId("answer-panel")).toHaveAttribute(
        "data-status",
        "queued",
        { timeout: 15_000 },
      );
      // The banner shows once the connection has been gone for its grace (5 s).
      await hider.getByText("Your answer has not been delivered").waitFor();
      await shoot(hider, look, "hider-not-delivered");

      await hider.context().setOffline(false);
      await expect(hider.getByTestId("answer-receipt")).toBeVisible({
        timeout: 30_000,
      });
      // The answer earned cards: the picker opens (SCR-12), and is taken.
      await takeDraw(hider);
      await shoot(hider, look, "hider-answered");
      await shoot(seeker, look, "seeker-answered");
    });

    test(`${look}: asserted and photo`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      const { hider, seeker } = await playUntilSeeking(browser, {
        position: SEEKERS,
        hiderPosition: { ...HIDER, accuracy: 500 },
        ...device,
      });
      await askFromCatalog(seeker, "radar");
      await hider.context().setGeolocation({ ...HIDER, accuracy: 500 });
      await openQuestionPage(hider);
      await expect(hider.getByTestId("answer-panel")).toHaveAttribute(
        "data-mode",
        "asserted",
      );
      await shoot(hider, look, "hider-asserted");
      await hider.getByRole("button", { name: /^no$/i }).click();
      await expect(hider.getByTestId("answer-receipt")).toBeVisible();
      await takeDraw(hider);

      await hider.context().setGeolocation(HIDER);
      await askFromCatalog(seeker, "photo");
      await openQuestionPage(hider);
      await expect(hider.getByTestId("photo-capture")).toBeVisible();
      await shoot(hider, look, "hider-photo");
      await hider.getByTestId("photo-capture").locator("input[type=file]")
        .first().setInputFiles({
          name: "answer.png",
          mimeType: "image/png",
          buffer: PICTURE,
        });
      await expect(hider.getByTestId("photo-preview")).toBeVisible();
      await hider.getByTestId("photo-sheet").getByRole("checkbox").check();
      await shoot(hider, look, "hider-photo-ready");
      await hider.getByTestId("photo-capture").getByRole("button", {
        name: /^send photo$/i,
      }).click();
      await expect(hider.getByTestId("photo-answer")).toBeVisible();
      await shoot(hider, look, "hider-photo-sent");
      await openQuestions(seeker);
    });
  }

  test("web: the cards", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
      game: {
        deck: { veto: 1, randomize: 1 },
      },
    });
    const session = await sessionOf(
      hider.context(),
      e2eEnv(),
      game.hider.email,
    );
    await askFromCatalog(seeker, "radar");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider, /veto/i);
    await askFromCatalog(seeker, "matching");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider);
    await expect.poll(async () => (await handOf(session, game.gameId)).length)
      .toBe(2);
    await askFromCatalog(seeker, "measuring");
    await hider.context().setGeolocation(HIDER);
    await openQuestionPage(hider);
    await settle(hider);
    await shoot(hider, "web", "hider-cards");
    await hider.getByRole("button", { name: /veto.*in hand/i }).click();
    await expect(hider.getByRole("alertdialog").or(hider.getByRole("dialog")))
      .toBeVisible();
    await shoot(hider, "web", "hider-card-confirm");
  });

  test("web: Curse of the Trickster", async ({ browser }) => {
    mkdirSync(dir!, { recursive: true });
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
    await askFromCatalog(seeker, "radar");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider, /trickster/i);
    await askFromCatalog(seeker, "matching");
    await answerWaitingQuestion(hider, game);
    await takeDraw(hider);
    await expect.poll(async () => (await handOf(session, game.gameId)).length)
      .toBe(2);
    const hand = await handOf(session, game.gameId);
    await sendIntent(session, game.gameId, "CastCurse", {
      cardId: hand.find((c) => c.defId === "x_curse_trickster")!.id,
      discard: {
        cardIds: [hand.find((c) => c.defId === "curse_right_turn")!.id],
      },
    });
    await askFromCatalog(seeker, "radar");
    await hider.context().setGeolocation(HIDER);
    await openQuestionPage(hider);
    await settle(hider);
    await shoot(hider, "web", "hider-trickster");
  });
});

async function openQuestions(seeker: Page): Promise<void> {
  await seeker.getByRole("navigation").getByRole("button", {
    name: /questions/i,
  }).click();
}
