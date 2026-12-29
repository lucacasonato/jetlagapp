// Notification settings and where a tapped notification opens (SCR-16, 03 §2.5
// P4, §7.2, §7.4) against the local stack. The settings are the account's, so
// the specs read them back through the api. A tap is what the service worker
// posts to a window after `notificationclick` (unit tested in
// `worker/push.test.ts`); the page turns it into a navigation. Copy is draft,
// so the checks use roles and test ids.
//
// Pictures of the settings (390 and 1280 wide, light and dark) are taken when
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/scr16-shots pnpm e2e:web -- --project=chromium notifications.spec.ts
import { mkdirSync } from "node:fs";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import {
  grantProducts,
  ownSession,
  type Session,
  signIn,
} from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import {
  askFromCatalog,
  closeContexts,
  HIDER,
  lastQuestionId,
  playUntilSeeking,
  SEEKERS,
} from "../src/game-setup.ts";
import { sessionOf } from "../src/accounts.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const PHONE = { width: 390, height: 844 };

/**
 * Signs the page's context in, and gives back a session of its own for the api
 * reads: a session shared with the page would end the page's token with every
 * refresh, and a save could fail in the middle of a spec.
 */
async function account(context: BrowserContext): Promise<Session> {
  const session = await signIn(context, env, mail, "Ada");
  grantProducts(session.account.userId, ["base"]);
  return await ownSession(context, env, mail, session.account);
}

interface Settings {
  master: boolean;
  categories: Record<string, boolean>;
  quietHours: { enabled: boolean; from: string; to: string; timeZone: string };
  hideDetails: boolean;
  mutedChats: string[];
}

async function settingsOf(session: Session): Promise<Settings> {
  return await session.call<Settings>("GET", "/v1/me/notifications");
}

async function openSettings(page: Page): Promise<void> {
  await page.goto(`${env.webUrl}/profile/notifications`);
  await expect(page.getByTestId("profile-notifications")).toBeVisible();
}

/** What the service worker posts to a window after a tap on a notification. */
async function tap(page: Page, route: string): Promise<void> {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.evaluate((route) =>
    navigator.serviceWorker.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "jetlag.push",
          event: "tap",
          payload: {
            id: "question_asked",
            category: null,
            threadId: null,
            data: { route },
          },
        },
      }),
    ), route);
}

test.describe("notification settings", () => {
  test("the Profile list leads to the notifications", async ({ page, context }) => {
    await account(context);
    await page.setViewportSize(PHONE);
    await page.goto(`${env.webUrl}/profile`);
    await expect(page.getByTestId("profile-home")).toBeVisible();
    await page.getByRole("button", { name: /Notifications/ }).click();
    await expect(page).toHaveURL(/\/profile\/notifications$/);
    await expect(page.getByTestId("profile-notifications")).toBeVisible();
  });

  test("a switch is saved to the account and is there after a reload", async ({ page, context }) => {
    const session = await account(context);
    expect((await settingsOf(session)).categories["chat"]).toBe(true);
    await openSettings(page);

    const chat = page.getByTestId("notifications-category-chat").getByRole(
      "switch",
    );
    await expect(chat).toBeChecked();
    await chat.uncheck({ force: true });
    await expect.poll(async () =>
      (await settingsOf(session)).categories["chat"]
    )
      .toBe(false);
    // Reactions start off, and the others were not touched.
    const saved = await settingsOf(session);
    expect(saved.categories["reactions"]).toBe(false);
    expect(saved.categories["lobby"]).toBe(true);

    await page.reload();
    await expect(page.getByTestId("profile-notifications")).toBeVisible();
    await expect(
      page.getByTestId("notifications-category-chat").getByRole("switch"),
    ).not.toBeChecked();
  });

  test("what a game needs has no switch, and the master switch holds the rest", async ({ page, context }) => {
    const session = await account(context);
    await openSettings(page);

    for (const id of ["turn", "questions", "deadlines", "curses", "pause"]) {
      const row = page.getByTestId(`notifications-required-${id}`);
      const required = row.getByRole("switch");
      await expect(required).toBeChecked();
      await expect(required).toBeDisabled();
      await expect(row).toContainText("Required during games");
    }

    await page.getByTestId("notifications-master").getByRole("switch")
      .uncheck({ force: true });
    await expect.poll(async () => (await settingsOf(session)).master).toBe(
      false,
    );
    for (const id of ["game_events", "chat", "tracker", "lobby", "system"]) {
      await expect(
        page.getByTestId(`notifications-category-${id}`).getByRole("switch"),
      ).toBeDisabled();
    }
    // The required ones stay on.
    await expect(
      page.getByTestId("notifications-required-questions").getByRole("switch"),
    ).toBeChecked();

    await page.getByTestId("notifications-master").getByRole("switch")
      .check({ force: true });
    await expect.poll(async () => (await settingsOf(session)).master).toBe(
      true,
    );
    await expect(
      page.getByTestId("notifications-category-chat").getByRole("switch"),
    ).toBeEnabled();
  });

  test("quiet hours, hiding details and the test notification", async ({ page, context }) => {
    const session = await account(context);
    // Tall enough for the whole page: a switch at the edge of the window is
    // still moving into place when WebKit clicks it.
    await page.setViewportSize({ width: 1280, height: 1300 });
    await openSettings(page);
    await expect(page.getByTestId("notifications-quiet-from")).toHaveCount(0);

    await page.getByTestId("notifications-quiet").getByRole("switch").check({
      force: true,
    });
    await expect(page.getByTestId("notifications-quiet-from")).toBeVisible();
    await page.getByTestId("notifications-quiet-from").getByLabel("From").fill(
      "21:30",
    );
    await page.getByTestId("notifications-quiet-to").getByLabel("To").fill(
      "06:45",
    );
    // WebKit's time picker takes the next click to close itself.
    await page.getByTestId("notifications-quiet-to").getByLabel("To").blur();
    await expect.poll(async () => (await settingsOf(session)).quietHours)
      .toMatchObject({ enabled: true, from: "21:30", to: "06:45" });
    // The times are in the zone of this device.
    const zone = await page.evaluate(() =>
      Intl.DateTimeFormat().resolvedOptions().timeZone
    );
    expect((await settingsOf(session)).quietHours.timeZone).toBe(zone);

    await page.getByTestId("notifications-details").getByRole("switch").check({
      force: true,
    });
    await expect.poll(async () => (await settingsOf(session)).hideDetails)
      .toBe(true);

    // No device of this account has notifications set up.
    await page.getByTestId("notifications-test").getByRole("button").click();
    await expect(page.getByTestId("notifications-test-result")).toBeVisible();
  });

  test("a browser that has not been asked, or said no, shows a warning", async ({ page, context }) => {
    await account(context);
    // What `Notification.permission` says: set before the page starts.
    const permit = async (permission: string) => {
      await page.addInitScript((permission) => {
        const stub = (globalThis as { Notification?: object }).Notification ??
          class {};
        Object.defineProperty(stub, "permission", {
          configurable: true,
          get: () => permission,
        });
        Object.defineProperty(stub, "requestPermission", {
          configurable: true,
          value: () => Promise.resolve(permission),
        });
        Object.defineProperty(globalThis, "Notification", {
          configurable: true,
          writable: true,
          value: stub,
        });
      }, permission);
    };
    const warning = page.getByTestId("notifications-permission");

    await permit("default");
    await openSettings(page);
    await expect(warning).toHaveAttribute("data-state", "notAsked");
    await expect(warning.getByRole("button")).toBeVisible();

    await permit("denied");
    await openSettings(page);
    await expect(warning).toHaveAttribute("data-state", "denied");

    await permit("granted");
    await openSettings(page);
    await expect(warning).toHaveCount(0);
  });
});

test.describe("a tapped notification", () => {
  test.afterEach(closeContexts);

  test("opens the question over the third tab, and a chat message over the Feed", async ({ browser }) => {
    const { game, hider, seeker } = await playUntilSeeking(browser, {
      position: SEEKERS,
      hiderPosition: HIDER,
    });
    await askFromCatalog(seeker, "radar");
    const questionId = await lastQuestionId(
      await sessionOf(hider.context(), env, game.hider.email),
      game.gameId,
    );
    const bar = hider.getByRole("navigation");
    const tab = (name: RegExp) => bar.getByRole("button", { name });

    // N7 Question asked: the question page, with no origin tab named, so the
    // third tab (the hider's Hand) stays selected.
    await tap(hider, `/games/${game.gameId}/questions/${questionId}`);
    await expect(hider.getByTestId("question-detail")).toBeVisible();
    await expect(hider).toHaveURL(
      new RegExp(`/games/${game.gameId}/questions/${questionId}$`),
    );
    await expect(tab(/hand/i)).toHaveAttribute("aria-current", "page");

    // N35 Chat message: the feed, on the channel.
    await tap(hider, `/games/${game.gameId}/feed/team`);
    await expect(hider.getByTestId("feed-tab")).toBeVisible();
    await expect(tab(/feed/i)).toHaveAttribute("aria-current", "page");

    // A route this version has no screen for opens the start.
    await tap(hider, `/games/${game.gameId}/nothing-like-this`);
    await expect(hider).toHaveURL(`${env.webUrl}/`);
  });

  test("a closed app opens at the route, and a signed-out person signs in first", async ({ browser }) => {
    // What the service worker does with no window open: `openWindow(route)`.
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const page = await context.newPage();
    const route = "/games/g1/questions/q1";
    await page.goto(`${env.webUrl}${route}`);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
    const saved = await page.evaluate(() =>
      sessionStorage.getItem("jl.returnTo")
    );
    expect(saved).toContain(route);

    // A tap on an open window of a signed-out person goes the same way.
    await page.goto(`${env.webUrl}/rules`);
    await expect(page.getByTestId("rules-home")).toBeVisible();
    await page.evaluate(() => sessionStorage.clear());
    await tap(page, route);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
    expect(await page.evaluate(() => sessionStorage.getItem("jl.returnTo")))
      .toContain(route);
    await context.close();
  });
});

const dir = process.env["E2E_SHOTS_DIR"];

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");

  test("the notification settings", async ({ page, context }) => {
    mkdirSync(dir!, { recursive: true });
    await account(context);
    for (const width of [390, 1280]) {
      for (const scheme of ["light", "dark"] as const) {
        // Tall, so the page shows whole.
        await page.setViewportSize({
          width,
          height: width === 390 ? 1500 : 1250,
        });
        await page.emulateMedia({ colorScheme: scheme });
        await openSettings(page);
        // Quiet hours on, so the times show.
        const quiet = page.getByTestId("notifications-quiet").getByRole(
          "switch",
        );
        if (!(await quiet.isChecked())) await quiet.check({ force: true });
        await expect(page.getByTestId("notifications-quiet-from"))
          .toBeVisible();
        await page.waitForTimeout(450);
        await page.screenshot({
          path: `${dir}/notifications-${width}-${scheme}.png`,
        });
      }
    }
  });
});
