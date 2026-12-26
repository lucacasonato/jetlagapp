// The game shell, roles and the hiding period (SCR-07a, 03 §1.1, §5.2) against
// the local stack on the sim clock. Two browser contexts, a hider and a seeker,
// play a game of the Monaco fixture map that bots started. Copy is draft, so
// the checks use roles, landmarks and test ids, not wording.
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { seedGame, signIn } from "../src/game-setup.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);

/** Everything the page keeps on this device: IndexedDB, local and session storage. */
async function storedText(page: Page): Promise<string> {
  return await page.evaluate(async () => {
    const parts: string[] = [];
    for (const area of [localStorage, sessionStorage]) {
      for (let i = 0; i < area.length; i++) {
        const key = area.key(i)!;
        parts.push(key, area.getItem(key) ?? "");
      }
    }
    const databases = await indexedDB.databases();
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
}

/**
 * Waits until the shell has opened the game: the role banner only draws from a
 * loaded game. The app has traded the refresh cookie for a session by then, and
 * leaving earlier would abandon a rotated token. A frame that says the game
 * did not open (or the page's error frame) ends the wait at once, with that
 * said, instead of after a timeout.
 */
async function gameReady(page: Page): Promise<void> {
  const banner = page.locator("[data-role][data-phase]");
  const stopped = page.locator(
    "[data-testid=error-frame], [data-testid=game-state]:not([data-state=loading])",
  );
  await expect(banner.or(stopped).first()).toBeVisible({ timeout: 30_000 });
  expect(await stopped.count(), "the game did not open").toBe(0);
  await expect(banner).toBeVisible();
}

/** Opens the game in a fresh context of the same browser, signed in. */
async function join(
  browser: import("@playwright/test").Browser,
  email: string,
  gameId: string,
): Promise<Page> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await signIn(page, email);
  await page.goto(`${env.webUrl}/games/${gameId}`);
  await gameReady(page);
  return page;
}

test.describe("the hiding period", () => {
  test("both sides on the sim clock: start, declare, lock", async ({ browser }) => {
    // The sign-in routes are rate limited on the sim clock, which only moves
    // when a test moves it.
    await clock.advance("PT2M");
    const game = await seedGame();
    const hider = await join(browser, game.hider.email, game.gameId);
    const seeker = await join(browser, game.seeker.email, game.gameId);

    // Roles: the banner says which side you are on, and the hider's tint.
    await expect(hider.locator("[data-role=hider][data-phase]")).toBeVisible();
    await expect(seeker.locator("[data-role=seeker][data-phase]"))
      .toBeVisible();

    // The third tab follows the role.
    await expect(
      hider.getByRole("navigation").getByRole("button", { name: /hand/i }),
    ).toBeVisible();
    await expect(
      seeker.getByRole("navigation").getByRole("button", {
        name: /questions/i,
      }),
    )
      .toBeVisible();
    await expect(
      hider.getByRole("navigation").getByRole("button", { name: /questions/i }),
    ).toHaveCount(
      0,
    );

    // Planning: only the hider can start the hiding period.
    await expect(hider.getByTestId("start-hiding")).toBeVisible();
    await expect(seeker.getByTestId("planning-panel")).toBeVisible();
    await expect(seeker.getByTestId("start-hiding")).toHaveCount(0);
    await hider.getByTestId("start-hiding").getByRole("button").click();

    // Both sides count down the same hiding period.
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-panel")).toHaveAttribute(
      "data-role",
      "seeker",
    );

    // The hider declares a station from the map's list.
    const picker = hider.getByTestId("station-picker");
    await expect(picker.getByRole("radio").first()).toBeVisible();
    const first = picker.getByRole("radio").first();
    const stationId = await first.inputValue();
    const stationName = (await picker.getByRole("radio").first()
      .evaluate((el) =>
        (el as HTMLInputElement).labels?.[0]?.textContent ?? ""
      )).trim();
    expect(stationName).not.toBe("");
    await first.check();
    await hider.getByTestId("declare-station").getByRole("button").click();
    await expect(hider.getByTestId("declared-station")).toContainText(
      stationName,
    );

    // The seeker was never sent the station.
    await expect(seeker.getByTestId("declared-station")).toHaveCount(0);
    await expect(seeker.getByTestId("station-picker")).toHaveCount(0);
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    const kept = await storedText(seeker);
    expect(kept).not.toContain(stationId);
    expect(kept).not.toContain("HiderStationDeclared");

    // The hiding period ends: the declared station is the zone, at once.
    await clock.advance("PT30M");
    await expect(hider.getByTestId("seeking-panel")).toBeVisible();
    await expect(hider.getByTestId("zone-station")).toContainText(stationName);
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible();
    await expect(seeker.getByTestId("confirming")).toHaveCount(0);
    await expect(hider.getByTestId("station-sheet")).toHaveCount(0);

    // Still nothing of it on the seeker's side.
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    expect(await storedText(seeker)).not.toContain(stationId);
  });

  test("a hider who has not declared confirms a station when it ends", async ({ browser }) => {
    // The sign-in routes are rate limited on the sim clock, which only moves
    // when a test moves it.
    await clock.advance("PT2M");
    const game = await seedGame();
    const hider = await join(browser, game.hider.email, game.gameId);
    const seeker = await join(browser, game.seeker.email, game.gameId);

    await hider.getByTestId("start-hiding").getByRole("button").click();
    await expect(hider.getByTestId("hiding-countdown")).toBeVisible();
    await expect(seeker.getByTestId("hiding-countdown")).toBeVisible();

    await clock.advance("PT30M");

    // The hider is blocked until a station is declared. The seekers wait.
    const sheet = hider.getByTestId("station-sheet");
    await expect(sheet).toBeVisible();
    await expect(seeker.getByTestId("confirming")).toBeVisible();
    await expect(seeker.getByTestId("seeking-panel")).toBeVisible();

    const first = sheet.getByRole("radio").first();
    await expect(first).toBeVisible();
    const stationId = await first.inputValue();
    const stationName =
      (await first.evaluate((el) =>
        (el as HTMLInputElement).labels?.[0]?.textContent ?? ""
      )).trim();
    await first.check();
    await sheet.getByTestId("declare-station").getByRole("button").click();

    await expect(hider.getByTestId("station-sheet")).toHaveCount(0);
    await expect(hider.getByTestId("zone-station")).toContainText(stationName);
    await expect(seeker.getByTestId("confirming")).toHaveCount(0);
    expect(await seeker.locator("body").innerText()).not.toContain(stationName);
    expect(await storedText(seeker)).not.toContain(stationId);
  });

  test("a seeker's address for the hider's tabs is not found", async ({ browser }) => {
    // The sign-in routes are rate limited on the sim clock, which only moves
    // when a test moves it.
    await clock.advance("PT2M");
    const game = await seedGame();
    const seeker = await join(browser, game.seeker.email, game.gameId);
    await seeker.goto(`${env.webUrl}/games/${game.gameId}/hand`);
    await expect(seeker.getByTestId("error-frame")).toBeVisible();
  });
});
