// Games, Profile and Rules (SCR-03, 03 §2.2, §2.4, §2.5) against the local
// stack. Accounts sign in over the api (`signIn`) and get the base game or the
// expansion straight from the database. Copy is draft and changes, so the
// checks use test ids, roles and what the api holds, and read names from the
// page.
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  grantProducts,
  revokeProducts,
  seedMaps,
  type Session,
  sessionOf,
  signIn,
} from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { seedGame, signIn as signInPage } from "../src/game-setup.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const clock = new SimClockClient(env.apiUrl);

type Product = "base" | "exp1";

/** An account with the given copies of the game. */
async function account(
  context: BrowserContext,
  products: readonly Product[] = ["base"],
  name = "Ada",
): Promise<Session> {
  // The sign-in routes are rate limited on the sim clock.
  await clock.advance("PT6M");
  const session = await signIn(context, env, mail, name);
  grantProducts(session.account.userId, products);
  return session;
}

/** A published map for the account, and the version a room can pin. */
function mapOf(userId: string): string {
  const id = `map_home_${userId.replace(/[^a-z0-9]/gi, "").slice(0, 12)}`;
  const versions = seedMaps(userId, [{
    id,
    title: "Zurich",
    stations: 312,
    published: { number: 1, at: "2026-12-12T10:00:00.000Z" },
  }]);
  return versions.get(id)!;
}

async function createRoom(
  session: Session,
  userId: string,
  name: string,
): Promise<string> {
  await session.refresh();
  const room = await session.call<{ id: string }>("POST", "/v1/rooms", {
    name,
    mapVersionId: mapOf(userId),
    size: "S",
    units: "metric",
    timeZone: "Europe/Zurich",
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  });
  return room.id;
}

async function openGames(page: Page): Promise<void> {
  await page.goto(`${env.webUrl}/`);
  await expect(page.getByTestId("games-home")).toBeVisible();
}

const PHONE = { width: 390, height: 844 };

test.describe("games", () => {
  test("an empty home offers to create a room and to join one", async ({ page, context }) => {
    await account(context);
    await page.setViewportSize(PHONE);
    await openGames(page);

    // One empty state holds the actions: no bar under it.
    const empty = page.getByTestId("games-empty");
    await expect(empty).toBeVisible();
    await expect(page.getByTestId("games-bar")).toHaveCount(0);
    await empty.getByRole("button", { name: "Join with a code" }).click();
    await expect(page).toHaveURL(/\/join$/);

    await page.goBack();
    await expect(page.getByTestId("games-empty")).toBeVisible();
    await page.getByTestId("games-empty").getByRole("button", {
      name: "Create room",
    }).click();
    await expect(page).toHaveURL(/\/rooms\/new$/);
  });

  test("a phone keeps the actions at the bottom, a wide window moves them to the head", async ({ page, context }) => {
    const session = await account(context);
    await createRoom(session, session.account.userId, "Lobby night");
    await page.setViewportSize(PHONE);
    await openGames(page);

    const bar = page.getByTestId("games-bar");
    await expect(bar).toBeVisible();
    await expect(page.getByTestId("games-actions")).toBeHidden();
    await bar.getByRole("button", { name: "Create room" }).click();
    await expect(page).toHaveURL(/\/rooms\/new$/);

    await page.goBack();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(bar).toBeHidden();
    const head = page.getByTestId("games-actions");
    await expect(head).toBeVisible();
    await head.getByRole("button", { name: "Join with a code" }).click();
    await expect(page).toHaveURL(/\/join$/);
  });

  test("without the base game the empty state leads with joining", async ({ page, context }) => {
    await account(context, []);
    await page.setViewportSize(PHONE);
    await openGames(page);

    const empty = page.getByTestId("games-empty");
    await empty.getByRole("button", { name: "Unlock creating rooms" }).click();
    await expect(page).toHaveURL(/\/unlock$/);

    await page.goBack();
    await page.getByTestId("games-empty").getByRole("button", {
      name: "Join with a code",
    }).click();
    await expect(page).toHaveURL(/\/join$/);
  });

  test("a live game is a card with the way back in, a lobby is a row", async ({ browser }) => {
    await clock.advance("PT6M");
    const game = await seedGame();
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await signInPage(page, game.hider.email);

    // The hider is in a started game. A second room is still a lobby.
    const session = await sessionOf(context, env, game.hider.email);
    const lobbyId = await createRoom(session, game.hider.userId, "Lobby night");

    await openGames(page);
    const live = page.getByTestId("games-live").getByTestId("room-card");
    await expect(live).toHaveCount(1);
    await expect(live).toHaveAttribute("data-room-id", game.gameId);
    // The card follows the game, so it says what the viewer is doing.
    await expect(live).toContainText(/You are (hiding|seeking)/);
    await expect(live).not.toContainText("Starts when seeking starts");

    const upcoming = page.getByTestId("games-upcoming").getByRole("button");
    await expect(upcoming).toHaveCount(1);
    await expect(upcoming).toContainText("Lobby night");
    await expect(upcoming).toContainText("No start time");
    await expect(upcoming).toContainText("1 player");

    await upcoming.click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${lobbyId}$`));
    await page.goBack();

    // The screen loads again, and the card grows when the game's state lands
    // above its button: press it once the card says what the viewer is doing.
    await expect(live).toContainText(/You are (hiding|seeking)/);
    await live.getByRole("button", { name: "Return to game" }).click();
    await expect(page).toHaveURL(new RegExp(`/games/${game.gameId}$`));
    await context.close();
  });
});

test.describe("profile", () => {
  test("shows who is signed in and where each setting is", async ({ page, context }) => {
    const session = await account(context, ["base"], "Grace");
    await page.setViewportSize(PHONE);
    await page.goto(`${env.webUrl}/profile`);
    const card = page.getByTestId("profile-card");
    await expect(card).toContainText("Grace");
    await expect(card).toContainText(session.account.email);

    // The unlocks row says what is unlocked.
    await page.getByRole("button", { name: /Unlocks/ }).click();
    await expect(page).toHaveURL(/\/profile\/unlocks$/);
    await expect(page.getByTestId("unlock-base")).toHaveAttribute(
      "data-unlocked",
      "true",
    );
    await expect(page.getByTestId("unlock-exp1")).toHaveAttribute(
      "data-unlocked",
      "false",
    );
    await page.getByTestId("unlock-exp1").getByRole("button", {
      name: "Unlock",
    }).click();
    await expect(page).toHaveURL(/\/unlock\/expansion$/);
  });

  test("a wide window keeps the list beside the page", async ({ page, context }) => {
    const session = await account(context, ["base"], "Grace");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${env.webUrl}/profile`);

    // The tab opens on Account, with the list beside it.
    const menu = page.getByTestId("profile-menu");
    await expect(menu).toContainText("Grace");
    await expect(menu).toContainText(session.account.email);
    await expect(page.getByTestId("profile-account")).toBeVisible();
    // Sign out is in the list: the page does not repeat it.
    await expect(page.getByTestId("account-sign-out")).toBeHidden();
    await expect(menu.getByRole("link", { name: "Account" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // A page opens beside the list, which stays, with the page marked.
    await menu.getByRole("link", { name: "Preferences" }).click();
    await expect(page).toHaveURL(/\/profile\/preferences$/);
    await expect(page.getByTestId("profile-preferences")).toBeVisible();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("link", { name: "Preferences" }))
      .toHaveAttribute("aria-current", "page");

    // The list is beside the page, not over it.
    const list = await menu.boundingBox();
    const detail = await page.getByTestId("profile-preferences").boundingBox();
    expect(list!.x + list!.width).toBeLessThanOrEqual(detail!.x);

    // Narrowing the window gives the phone's stack back.
    await page.setViewportSize(PHONE);
    await expect(page.getByTestId("profile-menu")).toHaveCount(0);
  });

  test("the display name is checked and saved to the account", async ({ page, context }) => {
    const session = await account(context, ["base"], "Grace");
    await page.goto(`${env.webUrl}/profile/account`);
    const field = page.getByRole("textbox", { name: "Display name" });
    await expect(field).toHaveValue("Grace");

    // Enter saves a name that was changed, and checks it first.
    await field.fill("   ");
    await field.press("Enter");
    await expect(page.getByTestId("name-saved")).toHaveCount(0);
    await expect(field).toHaveAttribute("aria-invalid", "true");

    // Leaving the field saves, with no button to press.
    await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
    await field.fill("Grace Hopper");
    await field.blur();
    await expect(page.getByTestId("name-saved")).toBeVisible();
    await session.refresh();
    const me = await session.call<{ displayName: string }>("GET", "/v1/me");
    expect(me.displayName).toBe("Grace Hopper");

    // The one device is this one, named by its browser and system.
    const devices = page.getByTestId("account-devices");
    await expect(devices).toContainText("This device");
    await expect(devices).toContainText(
      /(Chrome|Safari|Firefox|Edge)\W+on\W+(macOS|Linux|Windows)/,
    );

    // Escape gives the saved name back, with nothing sent.
    await field.fill("Someone else");
    await field.press("Escape");
    await expect(field).toHaveValue("Grace Hopper");
    await field.blur();
    await expect(page.getByTestId("name-saved")).toHaveCount(0);

    // The check is a confirmation: it is gone after a moment.
    await field.fill("Grace B. Hopper");
    await field.press("Enter");
    await expect(page.getByTestId("name-saved")).toBeVisible();
    await expect(page.getByTestId("name-saved")).toBeHidden({
      timeout: 5000,
    });
  });

  test("units are saved to the account and appearance to the device", async ({ page, context }) => {
    const session = await account(context);
    await page.goto(`${env.webUrl}/profile/preferences`);
    await expect(page.getByTestId("profile-preferences")).toBeVisible();

    await page.getByTestId("pref-units").getByRole("radio", {
      name: "Imperial",
    }).check({ force: true });
    await expect.poll(async () => {
      await session.refresh();
      return (await session.call<{ defaultUnits: string }>("GET", "/v1/me"))
        .defaultUnits;
    }).toBe("imperial");

    await page.getByTestId("pref-appearance").getByRole("radio", {
      name: "Dark",
    }).check({ force: true });
    await expect(page.locator("[data-theme=dark]").first()).toBeVisible();
    // It is still dark after a reload.
    await page.reload();
    await expect(page.locator("[data-theme=dark]").first()).toBeVisible();
  });

  test("signing out ends the session on this device", async ({ page, context }) => {
    await account(context);
    await page.goto(`${env.webUrl}/profile`);
    await expect(page.getByTestId("profile-home")).toBeVisible();

    await page.getByTestId("sign-out").getByRole("button", {
      name: "Sign out",
    }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sign out" })
      .click();
    await expect(page).toHaveURL(/\/welcome$/);

    // Nothing signs it back in.
    await page.goto(`${env.webUrl}/profile`);
    await expect(page).toHaveURL(/\/welcome$/);
  });

  test("signing out in one tab takes the other tabs to Welcome", async ({ page, context }) => {
    await account(context);
    await page.goto(`${env.webUrl}/`);
    await expect(page.getByRole("navigation")).toBeVisible();
    const other = await context.newPage();
    await other.goto(`${env.webUrl}/profile`);
    await expect(other.getByTestId("profile-home")).toBeVisible();

    await other.getByTestId("sign-out").getByRole("button", {
      name: "Sign out",
    }).click();
    await other.getByRole("dialog").getByRole("button", { name: "Sign out" })
      .click();
    await expect(other).toHaveURL(/\/welcome$/);
    // The first tab was not touched.
    await expect(page).toHaveURL(/\/welcome$/);
    await page.goto(`${env.webUrl}/profile`);
    await expect(page).toHaveURL(/\/welcome$/);
  });
});

test.describe("rules", () => {
  const chapter = (page: Page, title: string) =>
    page.getByTestId("rules-home").getByRole("button", { name: title });

  test("every chapter is listed, and the full rulebook is behind the unlock", async ({ page, context }) => {
    await account(context, []);
    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("rules-home")).toBeVisible();
    for (
      const title of [
        "Quickstart",
        "Setting Up Your Map",
        "Seeking",
        "Hiding",
        "General Tips",
        "Experimental Game Designs",
        "Expansion Pack 1",
      ]
    ) await expect(chapter(page, title)).toBeVisible();

    // Quickstart is open to everyone.
    await chapter(page, "Quickstart").click();
    await expect(page).toHaveURL(/\/rules\/quickstart$/);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
    await expect(page.getByTestId("rule-locked")).toHaveCount(0);

    // The other chapters show their titles and the way to unlock.
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-locked")).toBeVisible();
    await expect(page.getByTestId("rule-article")).toHaveCount(0);
    await page.getByTestId("rule-locked").getByRole("button", {
      name: "Unlock with your copy",
    }).or(page.getByTestId("rule-locked").getByRole("button")).first()
      .click();
    await expect(page).toHaveURL(/\/unlock$/);
  });

  test("the base game opens every chapter but the expansion", async ({ page, context }) => {
    await account(context, ["base"]);
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
    await expect(page.getByTestId("rule-locked")).toHaveCount(0);

    await page.goto(`${env.webUrl}/rules/expansion_pack_1`);
    await expect(page.getByTestId("rule-locked")).toBeVisible();
    await page.getByTestId("rule-locked").getByRole("button").click();
    await expect(page).toHaveURL(/\/unlock\/expansion$/);
  });

  test("the expansion unlock opens the expansion chapter", async ({ page, context }) => {
    await account(context, ["base", "exp1"]);
    await page.goto(`${env.webUrl}/rules/expansion_pack_1`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
    await expect(page.getByTestId("rule-locked")).toHaveCount(0);
  });

  test("values follow the units and game size the reader picks", async ({ page, context }) => {
    await account(context, ["base"]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${env.webUrl}/rules/quickstart`);
    const hidingZones = page.locator(
      "[data-testid=rule-article][data-article=hiding_zones]",
    );
    // The units and the game size are one menu.
    const choose = async (name: string) => {
      await page.getByTestId("rule-controls").getByRole("button").click();
      await page.getByRole("menu").getByRole("menuitemcheckbox", { name })
        .click();
    };

    await choose("Metric");
    await expect(hidingZones).toContainText("500 m");
    await expect(hidingZones).not.toContainText("mi from");

    await choose("Imperial");
    await expect(hidingZones).toContainText("mi");
    await expect(hidingZones).not.toContainText("500 m");

    // One size shows only that size's rows of the size tables.
    const sizes = page.locator(
      "[data-testid=rule-article][data-article=choosing_a_game_size]",
    );
    await expect(sizes.getByRole("row")).toHaveCount(3);
    await choose("Medium");
    await expect(sizes.getByRole("row")).toHaveCount(1);
  });

  test("a chapter that does not exist says so", async ({ page, context }) => {
    await account(context, []);
    await page.goto(`${env.webUrl}/rules/nope`);
    await expect(page.getByTestId("error-frame")).toBeVisible();
    await page.getByTestId("error-frame").getByRole("button").click();
    await expect(page).toHaveURL(/\/rules$/);
  });
});

// What a screen says before it knows what the account has unlocked, and when
// the device cannot find out. A lock is only for an account that is known to
// lack the product, and an unlock only for one that is known to have it.
test.describe("unlock state", () => {
  // The worker would answer for the api, past what a test blocks.
  test.use({ serviceWorkers: "block" });

  /** What the lock screens say. Any of it on screen is a lock. */
  const LOCK_TEXT =
    /Unlock with your copy|Unlock creating rooms|Not unlocked|Needs the game|Locked/;

  /** Records, from before the app starts, whether lock text ever showed. */
  async function watchForLocks(page: Page): Promise<() => Promise<string[]>> {
    await page.addInitScript((source) => {
      const pattern = new RegExp(source);
      const seen: string[] = [];
      (globalThis as unknown as { __locks: string[] }).__locks = seen;
      const look = () => {
        const text = document.body?.innerText ?? "";
        const found = text.split("\n").filter((line) => pattern.test(line));
        for (const line of found) if (!seen.includes(line)) seen.push(line);
        if (
          document.querySelector("[data-testid=rule-locked]") &&
          !seen.includes("rule-locked")
        ) seen.push("rule-locked");
      };
      new MutationObserver(look).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    }, LOCK_TEXT.source);
    return () =>
      page.evaluate(() =>
        (globalThis as unknown as { __locks: string[] }).__locks
      );
  }

  const slow = (page: Page, ms: number) =>
    page.route("**/v1/me/entitlements", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      await route.continue();
    });

  test("an unlocked account loading shows a placeholder, never a lock", async ({ page, context }) => {
    await account(context, ["base", "exp1"]);
    const locks = await watchForLocks(page);
    await slow(page, 1200);

    // Nothing is kept on this device yet: the chapter waits for the answer.
    await page.goto(`${env.webUrl}/rules/expansion_pack_1`);
    await expect(page.getByTestId("rule-loading")).toBeVisible();
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
    expect(await locks()).toEqual([]);

    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("rules-home")).toBeVisible();
    await page.goto(`${env.webUrl}/profile/unlocks`);
    await expect(page.getByTestId("unlock-base")).toHaveAttribute(
      "data-unlocked",
      "true",
    );
    await page.goto(`${env.webUrl}/`);
    await expect(page.getByTestId("games-home")).toBeVisible();
    expect(await locks()).toEqual([]);
  });

  test("a returning account is right at once, whatever the api is doing", async ({ page, context }) => {
    await account(context, ["base"]);
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();

    // The second visit starts from what the device kept, with a slow answer.
    const locks = await watchForLocks(page);
    await slow(page, 3000);
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible({
      timeout: 2000,
    });
    await expect(page.getByTestId("rule-loading")).toHaveCount(0);
    expect(await locks()).toEqual([]);
  });

  test("offline, what the device kept stands: chapters and the rules list stay as they were", async ({ page, context }) => {
    await account(context, ["base", "exp1"]);
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();

    const locks = await watchForLocks(page);
    // The api is out of reach. The app's own files still load.
    await context.route(
      "**/v1/**",
      (route) => route.abort("internetdisconnected"),
    );
    await page.reload();
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
    await expect(page.getByTestId("rule-offline")).toHaveCount(0);

    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("rules-home")).toBeVisible();
    await expect(page.getByRole("button", { name: "Unlock" })).toHaveCount(0);
    expect(await locks()).toEqual([]);
  });

  test("a game list that cannot load still offers what the account may do", async ({ page, context }) => {
    test.setTimeout(60_000);
    await account(context, ["base"]);
    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("rules-home")).toBeVisible();
    // The session is in memory. The api goes away after the page started.
    await context.route(
      "**/v1/**",
      (route) => route.abort("internetdisconnected"),
    );
    await page.getByRole("navigation").getByRole("button", { name: "Games" })
      .click();
    // The client retries a lost connection for a while before it gives up.
    await expect(page.getByTestId("games-failed")).toBeVisible({
      timeout: 25_000,
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    const head = page.getByTestId("games-actions");
    await expect(head.getByRole("button", { name: "Create room" }))
      .toBeVisible();
    await expect(page.getByText(LOCK_TEXT)).toHaveCount(0);
  });

  test("offline with nothing kept, nothing is locked and nothing is opened", async ({ page, context }) => {
    // Signed in over the api, so the browser has the session cookie, but this
    // device has never loaded the app for the account.
    await account(context, ["base"]);
    const locks = await watchForLocks(page);
    await context.route(
      "**/v1/**",
      (route) => route.abort("internetdisconnected"),
    );

    await page.goto(`${env.webUrl}/rules/hiding`);
    const offline = page.getByTestId("rule-offline");
    await expect(offline).toBeVisible();
    await expect(offline).toContainText("Connect to check your unlocks");
    await expect(page.getByTestId("rule-article")).toHaveCount(0);
    await expect(page.getByTestId("rule-locked")).toHaveCount(0);
    expect(await locks()).toEqual([]);

    // What is open to everyone still is.
    await page.goto(`${env.webUrl}/rules/quickstart`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();
  });

  test("a revoked unlock shows on the next successful read", async ({ page, context }) => {
    const session = await account(context, ["base"]);
    await page.goto(`${env.webUrl}/rules/hiding`);
    await expect(page.getByTestId("rule-article").first()).toBeVisible();

    revokeProducts(session.account.userId);
    await page.reload();
    // The kept copy shows first. The answer then replaces it.
    await expect(page.getByTestId("rule-locked")).toBeVisible();
  });
});
