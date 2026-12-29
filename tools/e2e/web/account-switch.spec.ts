// Another account in the same app (V2-8): what the last one had unlocked and
// which games it was in never reach the next one. A is unlocked and in a game,
// B is in another game and has not unlocked anything. After A leaves and B
// signs in, the Games list shows B's game and the rules are locked for B.
//
// Two ways out are run: signing out on purpose (the page is loaded again), and
// a session the server ended (the page stays, and Welcome opens inside it).
// The second one keeps every client, store and promise of A alive in the page
// while B signs in, which is the case a reload hides.
//
// Copy is draft and changes, so buttons and fields are found by the text of
// the catalog (`t()`), and copy the specs also check by test ids.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type Browser,
  expect,
  type Page,
  type Route,
  test,
} from "@playwright/test";
import { grantProducts, revokeProducts } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import {
  closeContexts,
  newEmail,
  type SeededGame,
  seedGame,
  signIn as signInPage,
} from "../src/game-setup.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);

const messageDir = fileURLToPath(
  new URL("../../../messages/en/", import.meta.url),
);
const catalog: Record<string, string> = {};
for (const file of ["onboarding", "common"]) {
  Object.assign(
    catalog,
    JSON.parse(readFileSync(`${messageDir}${file}.json`, "utf8")),
  );
}

function t(key: string): string {
  const text = catalog[key];
  if (text === undefined) throw new Error(`no message ${key}`);
  return text;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exact = (key: string) => new RegExp(`^${escape(t(key))}$`);

test.afterEach(closeContexts);

/**
 * A in a game and unlocked in full; B in another game and unlocked in nothing.
 * B has a name, so signing in as B goes straight to home.
 */
async function accounts(browser: Browser) {
  const a = await seedGame({ emails: [newEmail(), newEmail()] });
  const b = await seedGame({ emails: [newEmail(), newEmail()] });
  grantProducts(a.hider.userId, ["base", "exp1"]);
  revokeProducts(b.hider.userId);
  const naming = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    await signInPage(await naming.newPage(), b.hider.email, { name: "Bea" });
  } finally {
    await naming.close();
  }
  expect(a.gameId).not.toBe(b.gameId);
  return { a, b };
}

const tab = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("button", { name });

const chapter = (page: Page, title: string) =>
  page.getByTestId("rules-home").getByRole("button", { name: title });

/** The Games list names these rooms as live, and no other. */
async function expectGames(page: Page, mine: SeededGame, theirs: SeededGame) {
  await expect(page.getByTestId("games-home")).toBeVisible();
  await expect(page.getByTestId("games-loading")).toHaveCount(0);
  const live = page.getByTestId("games-live").getByTestId("room-card");
  await expect(live).toHaveCount(1);
  await expect(live).toHaveAttribute("data-room-id", mine.gameId);
  await expect(
    page.locator(`[data-room-id="${theirs.gameId}"]`),
  ).toHaveCount(0);
}

/** A reads every chapter, the expansion too. */
async function expectUnlocked(page: Page) {
  await tab(page, "Rules").click();
  await expect(page.getByTestId("rules-home")).toBeVisible();
  await chapter(page, "Hiding").click();
  await expect(page.getByTestId("rule-article").first()).toBeVisible();
  await expect(page.getByTestId("rule-locked")).toHaveCount(0);
  await page.goBack();
  await chapter(page, "Expansion Pack 1").click();
  await expect(page.getByTestId("rule-article").first()).toBeVisible();
  await expect(page.getByTestId("rule-locked")).toHaveCount(0);
}

/** B reads the quickstart and nothing else: the rest says how to unlock. */
async function expectLocked(page: Page) {
  await tab(page, "Rules").click();
  await expect(page.getByTestId("rules-home")).toBeVisible();
  await chapter(page, "Hiding").click();
  await expect(page.getByTestId("rule-locked")).toBeVisible();
  await expect(page.getByTestId("rule-article")).toHaveCount(0);
  await page.goBack();
  await chapter(page, "Expansion Pack 1").click();
  await expect(page.getByTestId("rule-locked")).toBeVisible();
  await expect(page.getByTestId("rule-article")).toHaveCount(0);
}

/** From Welcome through the email code, with whatever the screens ask on the way. */
async function signInByEmail(page: Page, email: string) {
  const known = await mail.knownIds(email);
  await page.getByRole("button", {
    name: exact("onboarding.welcome.getStarted"),
  }).click();
  await page.getByRole("button", { name: exact("onboarding.signIn.email") })
    .click();
  await page.getByLabel(t("onboarding.email.label")).fill(email);
  await page.getByRole("button", { name: exact("onboarding.email.send") })
    .click();
  await expect(page.getByTestId("sign-in-code")).toBeVisible();
  const { code } = await mail.waitForCode(email, { ignore: known });
  await page.getByLabel(t("onboarding.otp.label")).fill(code);
  // Passkeys are offered once; the others go straight to home.
  const offer = page.getByTestId("sign-in-passkey");
  await expect(offer.or(page.getByRole("navigation"))).toBeVisible();
  if (await offer.isVisible()) {
    await offer.getByRole("button", {
      name: new RegExp(
        `^(${escape(t("onboarding.passkey.skip"))}|${
          escape(t("onboarding.passkey.continueWithout"))
        })$`,
      ),
    }).click();
  }
  await expect(page).toHaveURL(`${env.webUrl}/`);
  await expect(page.getByRole("navigation")).toBeVisible();
}

test.describe("another account takes the app", () => {
  // The worker would answer for the api, past what a test holds or refuses.
  test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

  test("signing out and in as another account shows that account's games and unlocks", async ({ page, browser }) => {
    const { a, b } = await accounts(browser);
    await signInPage(page, a.hider.email);
    await page.goto(`${env.webUrl}/`);
    await expectGames(page, a, b);
    await expectUnlocked(page);

    await tab(page, "Profile").click();
    await page.getByTestId("sign-out").getByRole("button", {
      name: "Sign out",
    }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sign out" })
      .click();
    await expect(page).toHaveURL(/\/welcome$/);

    await signInByEmail(page, b.hider.email);
    await expectGames(page, b, a);
    await expectLocked(page);
  });

  test("a session the server ended, then another account in the same page", async ({ page, browser }) => {
    const { a, b } = await accounts(browser);
    await signInPage(page, a.hider.email);
    await page.goto(`${env.webUrl}/`);
    await expectGames(page, a, b);
    await expectUnlocked(page);
    await tab(page, "Games").click();
    await expectGames(page, a, b);

    // Nothing may load the page again from here on: all of A's clients live.
    await page.evaluate(() => {
      (globalThis as { __sameLoad?: boolean }).__sameLoad = true;
    });

    // A's unlocks are being read and the answer is on its way: the request is
    // held at the page's door until B is in, as a slow connection holds it.
    let held = 0;
    let release: () => void = () => {};
    const late = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/v1/me/entitlements", async (route) => {
      held += 1;
      if (held > 1) return await route.fallback();
      const answer = await route.fetch();
      await late;
      await route.fulfill({ response: answer }).catch(() => {});
    });
    await tab(page, "Rules").click();
    await expect.poll(() => held).toBe(1);

    // The server refuses A's session: the games are answered 401 and the
    // refresh is refused. The page finds out on its own, and the router sends
    // A to Welcome.
    const refused = (code: string) => (route: Route) =>
      route.fulfill({
        status: 401,
        contentType: "application/problem+json",
        body: JSON.stringify({
          type: "about:blank",
          status: 401,
          code,
          params: {},
          requestId: "account-switch",
        }),
      });
    const rooms = /\/v1\/rooms(\?|$)/;
    await page.route(rooms, refused("auth.unauthenticated"));
    await page.route("**/v1/auth/refresh", refused("auth.refresh_invalid"));
    await tab(page, "Games").click();
    await expect(page).toHaveURL(/\/welcome$/);
    await page.unroute(rooms);
    await page.unroute("**/v1/auth/refresh");

    // B is in while A's answer is still on its way: B's games and unlocks do
    // not wait for it, and are not A's when it arrives.
    await signInByEmail(page, b.hider.email);
    await expectGames(page, b, a);
    release();
    await expectGames(page, b, a);
    await expectLocked(page);
    expect(
      await page.evaluate(() =>
        (globalThis as { __sameLoad?: boolean }).__sameLoad
      ),
    ).toBe(true);
  });
});
