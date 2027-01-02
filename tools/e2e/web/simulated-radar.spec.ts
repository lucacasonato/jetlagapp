// A solo tester plays both sides: the seeker and the hider each simulate a
// position (local and staging builds only), the seeker asks a 2 km radar and
// the hider answers it. Everything the game reads a position from is the
// simulated one, on the phone and on the server, so the answer is "yes" when
// the two are 1 km apart and "no" when they are 3 km apart. Copy is draft, so
// the checks use test ids and the events the seekers get.
import { expect, type Page, test } from "@playwright/test";
import { gameView, sessionOf } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  holdSendAnswer,
  openQuestionPage,
  openQuestions,
  playUntilSeeking,
  showTab,
} from "../src/game-setup.ts";

test.afterEach(closeContexts);

/** Where the simulator keeps its position for a tab (`simulated-location.ts`). */
const STORAGE_KEY = "jetlag.simulatedLocation";
const SEEKERS_AT = { lat: 43.7396, lon: 7.4276 };
/** A metre of latitude, near enough. */
const DEGREES_PER_METRE = 1 / 111_195;
/** The 2 km radar of the catalog (a mile in the imperial one). */
const RADAR = "radar.r3";

/** This tab is at `at` from now on, as if the tester had clicked the map. */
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

/** `from`, `metres` to the north. */
const northOf = (from: typeof SEEKERS_AT, metres: number) => ({
  lat: from.lat + metres * DEGREES_PER_METRE,
  lon: from.lon,
});

async function askRadar(seeker: Page): Promise<void> {
  await openQuestions(seeker);
  await showTab(seeker, /^ask$/i);
  const catalog = seeker.getByTestId("question-catalog");
  await catalog.getByRole("button", { name: /radar/i }).first().click();
  await catalog.locator(`li[data-question="${RADAR}"]`).getByRole("button", {
    name: /^ask$/i,
  }).click();
  const sheet = seeker.getByTestId("ask-sheet");
  await expect(sheet).toHaveAttribute("data-state", "valid");
  // Before asking, the sheet shows what a yes and a no would keep, around
  // where the seeker stands.
  const preview = sheet.getByTestId("ask-preview");
  await expect(preview).toHaveAttribute("data-variant", "radar");
  await expect(preview).toHaveAttribute("data-mode", "preview");
  await sheet.getByRole("button", { name: /^ask$/i }).click();
  await expect(sheet).toBeHidden();
}

for (
  const [metres, answer] of [[1000, "yes"], [3000, "no"]] as const
) {
  test(`a 2 km radar with the players ${metres / 1000} km apart is "${answer}"`, async ({ browser }) => {
    // No geolocation on either device: the only positions are the made-up ones.
    const { game, hider, seeker } = await playUntilSeeking(browser);
    // The page tells the server where the hider is, as it does every few
    // seconds; the first one can leave before the page knows the server's time
    // (the sim clock jumped), so the question waits for the second.
    let uploads = 0;
    hider.on("response", (response) => {
      if (response.url().includes("/locations") && response.ok()) uploads++;
    });
    await simulate(seeker, SEEKERS_AT);
    await simulate(hider, northOf(SEEKERS_AT, metres));
    await expect.poll(() => uploads).toBeGreaterThanOrEqual(2);

    // The game's server reads the hider's position too, for what it works out
    // itself. The page sends the made-up one, and a test server takes it.
    const env = e2eEnv();
    const hiderSession = await sessionOf(
      hider.context(),
      env,
      game.hider.email,
    );

    await askRadar(seeker);
    await openQuestionPage(hider);

    // The hider sees where the seekers asked from, and when, with both
    // outcomes of the radar around it.
    const hiderMap = hider.getByTestId("question-map");
    await expect(hiderMap).toHaveAttribute("data-mode", "preview");
    await expect(hiderMap.getByTestId("asked-from")).toBeVisible();

    // The server's own computation at the ask, from the position it holds.
    await expect.poll(async () => {
      const computed = (await gameView(hiderSession, game.gameId)).streams
        .flatMap((s) => s.items).find((item) => item.type === "AnswerComputed");
      return (computed?.data["answer"] as { kind: string } | null)?.kind;
    }).toBe(answer);

    // The answer is worked out on the hider's phone from the made-up position.
    const panel = hider.getByTestId("answer-panel");
    await expect(panel).toHaveAttribute("data-mode", "computed");
    await expect(panel).toHaveAttribute("data-status", "ready");
    await holdSendAnswer(hider);
    await expect(hider.getByTestId("answer-receipt")).toBeVisible();
    // Answered: the page keeps the side of the answer.
    await expect(hiderMap).toHaveAttribute("data-mode", "result");
    await expect(hiderMap.getByTestId("asked-from")).toBeVisible();

    // The seeker's page of the question shows the same.
    await showTab(seeker, /history/i);
    await seeker.getByTestId("question-history").locator(
      "li[data-state=answered]",
    ).first().getByRole("button").first().click();
    const seekerMap = seeker.getByTestId("question-map");
    await expect(seekerMap).toHaveAttribute("data-mode", "result");
    await expect(seekerMap).toHaveAttribute("data-variant", "radar");

    // The server recomputed it from the same position and agrees.
    const session = await sessionOf(seeker.context(), env, game.seeker.email);
    const answered = (await gameView(session, game.gameId)).streams
      .flatMap((s) => s.items).find((item) => item.type === "QuestionAnswered");
    expect((answered?.data["answer"] as { kind: string }).kind).toBe(answer);

    // The seekers' map crosses out the side the hider is not on, and draws
    // nothing over the rest. Nearly all of the Monaco fixture is inside a
    // 2 km radar around the seekers: after a "yes" only its far ends are
    // crossed out and every station is still possible, after a "no" the
    // circle is crossed out and the stations beyond it remain.
    await seeker.getByRole("navigation").getByRole("button", { name: /^map$/i })
      .click();
    const map = seeker.getByTestId("game-map");
    await expect(map).toHaveAttribute("data-questions", "1");
    await expect(map).toHaveAttribute("data-shading", "hatched");
    await expect(map).toHaveAttribute("data-applied", "1");
    const [left, all] = (await map.getAttribute("data-remaining") ?? "0/0")
      .split("/").map(Number);
    expect(all).toBeGreaterThan(0);
    if (answer === "yes") expect(left).toBe(all);
    else {
      expect(left).toBeGreaterThan(0);
      expect(left).toBeLessThan(all!);
    }
  });
}
