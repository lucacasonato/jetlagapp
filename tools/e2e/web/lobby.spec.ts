// Invites and the lobby (SCR-06, 03 §4.3-4.5) against the local stack, in three
// browser contexts: the host and two players. The host shares an invite, one
// player joins by its link and the other by its code, the teams form, the
// players say they are ready, the host starts and everyone sees the start
// sequence. Copy is draft and changes, so the checks use test ids and roles,
// and read names from the page.
// TODO(SCR-01): sign in through the screens instead of `signIn`. TODO(SRV-04):
// the stack's seed grants the base game and a map instead of `provision`.
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { ownSession, type Session, signIn } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { provision } from "../src/provision.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);

interface Player {
  context: BrowserContext;
  session: Session;
  page: Page;
}

interface Room {
  id: string;
  mapVersionId: string;
}

async function player(browser: Browser, name: string): Promise<Player> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  // The page holds this sign-in; the spec's calls use a session of their own.
  const signedIn = await signIn(context, env, mail, name);
  const session = await ownSession(context, env, mail, signedIn.account);
  return { context, session, page: await context.newPage() };
}

/** The host's room, made through the api: the stepper is SCR-05's. */
async function createRoom(host: Player): Promise<Room> {
  const { mapVersionId } = provision(host.session.account.userId);
  const room = await host.session.call<{ id: string }>("POST", "/v1/rooms", {
    name: "Monaco weekend",
    mapVersionId,
    size: "S",
    units: "metric",
    timeZone: "Europe/Monaco",
    // No game days: the game starts when the host says so.
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  });
  return { id: room.id, mapVersionId };
}

/** Loads `url`. */
async function visit(page: Page, url: string): Promise<void> {
  await page.goto(url);
}

/** The heading of each team of the board (the "not on a team" list has one too). */
/** The start sequence. The confirm dialog can still be fading out beside it. */
const sequence = (page: Page) => page.locator("[role=dialog][data-kind=start]");

const teamNames = (page: Page) =>
  page.getByTestId("teams").locator("ol > li").getByRole("heading", {
    level: 4,
  });

const readyRow = (page: Page, check: string) =>
  page.locator(`[data-testid=readiness-row][data-check^="${check}"]`);

test.describe("invite and lobby", () => {
  test("the host shares, two players join by link and by code, and the game starts", async ({ browser, browserName }) => {
    test.setTimeout(120_000);
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    const bo = await player(browser, "Bo");
    try {
      const room = await createRoom(host);
      const lobby = `${env.webUrl}/rooms/${room.id}`;

      // -- The host opens the lobby and makes two teams.
      await visit(host.page, lobby);
      await expect(host.page.getByTestId("lobby")).toBeVisible();
      await expect(host.page.getByTestId("teams")).toContainText("1");
      for (const team of [1, 2]) {
        await host.page.getByTestId("add-team").getByRole("button").click();
        await expect(teamNames(host.page)).toHaveCount(team);
      }
      const [first, second] = await teamNames(host.page).allTextContents();
      expect(first).not.toBe(second);

      // -- The invite: a link, a QR code and a join code.
      await host.page.getByTestId("open-invite").getByRole("button").click();
      const sheet = host.page.getByTestId("invite-sheet");
      await expect(sheet.getByRole("img")).toBeVisible();
      // `innerText` would carry the line break where the long link wraps (it
      // does in WebKit), so read the text itself.
      const link = ((await sheet.getByText(/\/join\/[\w-]{16,}/).first()
        .textContent()) ?? "").replace(/\s+/g, "");
      const code = (await sheet.getByText(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/).first()
        .innerText()).replace("-", "");
      expect(code).toMatch(/^[A-Z0-9]{6}$/);
      // The link points at the web app's own origin in a real deployment. Here
      // the app is served on the suite's port.
      const token = /\/join\/([\w-]+)/.exec(link)?.[1] ?? "";
      expect(token.length).toBeGreaterThanOrEqual(16);
      // Copying puts the same link on the clipboard. Only Chromium lets a
      // spec read the clipboard.
      if (browserName === "chromium") {
        // Permissions that are not listed become "denied", and a denied
        // location blocks the start.
        await host.context.grantPermissions(
          ["clipboard-read", "clipboard-write", "geolocation"],
          { origin: env.webUrl },
        );
        await sheet.getByTestId("share-link").getByRole("button").first()
          .click();
        await expect.poll(() =>
          host.page.evaluate(() => navigator.clipboard.readText())
        ).toBe(link);
      }
      await host.page.keyboard.press("Escape");

      // -- Ada joins by the link: the landing page names the room and its host.
      await visit(ada.page, `${env.webUrl}/join/${token}`);
      const landing = ada.page.getByTestId("invite-landing");
      await expect(landing).toHaveAttribute("data-state", "ready");
      await expect(landing).toContainText("Monaco weekend");
      await expect(landing).toContainText("Hana");
      await ada.page.getByTestId("join-room").getByRole("button").click();
      await expect(ada.page).toHaveURL(lobby);
      await expect(ada.page.getByTestId("lobby")).toBeVisible();

      // -- Bo joins by the code, typed the way someone reads it out.
      await visit(bo.page, `${env.webUrl}/join`);
      await bo.page.getByRole("textbox").fill(code.toLowerCase());
      await bo.page.getByTestId("join-submit").getByRole("button").click();
      await expect(bo.page).toHaveURL(lobby);
      await expect(bo.page.getByTestId("lobby")).toBeVisible();

      // A wrong code says so and stays on the page.
      // (Checked on a second visit below, with the other tests.)

      // -- The board, seen by everyone: three players, nobody on a team yet.
      for (const { page } of [host, ada, bo]) {
        await expect(page.getByTestId("teams")).toContainText("3");
      }
      await expect(host.page.getByTestId("start-button")).toHaveAttribute(
        "data-enabled",
        "false",
      );
      await expect(readyRow(host.page, "teams")).toHaveAttribute(
        "data-status",
        "blocked",
      );

      // -- The host moves Ada and herself with the menu on the row.
      const board = host.page.getByTestId("teams");
      for (const name of ["Ada", "Hana"]) {
        await board.getByRole("button", { name: new RegExp(name) }).click();
        await host.page.getByRole("menu", { name: new RegExp(name) })
          .getByRole("menuitem", { name: new RegExp(first!) }).click();
      }
      // Ada sees where she is without reloading.
      await expect(
        ada.page.getByTestId("teams").locator("li", { hasText: first! })
          .getByText("Ada", { exact: true }),
      ).toBeVisible({ timeout: 15_000 });

      // -- Bo moves himself: members can only move themselves.
      await expect(
        bo.page.getByTestId("teams").getByRole("button", { name: /Move/ }),
      ).toHaveCount(0);
      await bo.page.getByTestId("my-team").getByRole("combobox")
        .selectOption({ label: second! });
      await expect(
        host.page.getByTestId("teams").locator("li", { hasText: second! })
          .getByText("Bo", { exact: true }),
      ).toBeVisible({ timeout: 15_000 });

      // -- Teams are fine. Nobody has said they are ready, so the start waits.
      await expect(readyRow(host.page, "teams")).toHaveAttribute(
        "data-status",
        "ok",
        { timeout: 15_000 },
      );
      await expect(readyRow(host.page, "ready").first()).toHaveAttribute(
        "data-status",
        "blocked",
      );
      await expect(host.page.getByTestId("start-button")).toHaveAttribute(
        "data-enabled",
        "false",
      );

      // -- This device's own reports show as warnings, not blockers.
      await expect(readyRow(host.page, "notifications").first())
        .toHaveAttribute("data-status", "warn");
      // The web cannot keep an offline map yet and says so.
      await expect(host.page.getByTestId("offline-pack")).toHaveAttribute(
        "data-state",
        "none",
      );

      // -- Everyone taps "I'm ready".
      for (const { page } of [ada, bo, host]) {
        await page.getByTestId("ready-button").getByRole("button").click();
        await expect(page.getByTestId("ready-button")).toHaveAttribute(
          "data-ready",
          "true",
        );
      }
      await expect(host.page.getByTestId("start-button")).toHaveAttribute(
        "data-enabled",
        "true",
        { timeout: 15_000 },
      );
      // Members wait for the host: they have no start button.
      await expect(ada.page.getByTestId("start-button")).toHaveCount(0);

      // -- "Before you start" links to the rules.
      const before = host.page.getByTestId("before-you-start");
      await expect(before.getByRole("button")).not.toHaveCount(0);
      await before.getByRole("button").nth(1).click();
      await expect(host.page).toHaveURL(/\/rules\//);
      await host.page.goBack();
      await expect(host.page.getByTestId("lobby")).toBeVisible();

      // -- The host starts. Everyone gets the sequence at once.
      await host.page.getByTestId("start-button").getByRole("button").click();
      await host.page.getByRole("dialog").getByRole("button").last().click();
      for (const { page } of [host, ada, bo]) {
        // The sequence covers the app: it is a dialog, drawn outside the page.
        await expect(sequence(page)).toBeVisible({
          timeout: 15_000,
        });
      }
      for (const { page } of [host, ada, bo]) {
        await expect(page.getByTestId("start-sequence")).toHaveAttribute(
          "data-phase",
          "reveal",
          { timeout: 15_000 },
        );
      }
      // One team hides first, and its players are told so.
      const hidingNow = [];
      for (const { page } of [host, ada, bo]) {
        const text = await sequence(page).innerText();
        hidingNow.push(text);
      }
      expect(new Set(hidingNow.map((text) => text.split("\n")[0])).size)
        .toBe(2);

      // -- They go on to the game.
      for (const { page } of [host, ada, bo]) {
        await sequence(page).getByRole("button").click();
        await expect(page).toHaveURL(`${env.webUrl}/games/${room.id}`);
      }

      // A started room opens the game, not the lobby.
      await visit(ada.page, lobby);
      await expect(ada.page).toHaveURL(`${env.webUrl}/games/${room.id}`);
    } finally {
      await host.context.close();
      await ada.context.close();
      await bo.context.close();
    }
  });

  test("the host removes a team and its players become unassigned for everyone", async ({ browser }) => {
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    try {
      const room = await createRoom(host);
      const api = host.session;
      const invite = await api.call<{ link: string }>(
        "POST",
        `/v1/rooms/${room.id}/invites`,
        { roomId: room.id, reset: false },
      );
      const token = /\/join\/([\w-]+)/.exec(invite.link)?.[1] ?? "";
      await ada.session.call("POST", `/v1/invites/${token}/accept`, {});
      const teams: Record<string, string> = {};
      const colors = [
        ["Reds", "team-1"],
        ["Blues", "team-2"],
        ["Greens", "team-3"],
      ] as const;
      for (const [name, color] of colors) {
        const made = await api.call<{ id: string }>(
          "POST",
          `/v1/rooms/${room.id}/teams`,
          { roomId: room.id, name, color },
        );
        teams[name] = made.id;
      }
      // Hana and Ada on the Blues, nobody on the Greens.
      for (const who of [host, ada]) {
        const userId = who.session.account.userId;
        await api.call("PUT", `/v1/rooms/${room.id}/members/${userId}`, {
          roomId: room.id,
          userId,
          teamId: teams["Blues"],
        });
      }

      const lobby = `${env.webUrl}/rooms/${room.id}`;
      await visit(host.page, lobby);
      await visit(ada.page, lobby);
      await expect(teamNames(host.page)).toHaveText([
        "Reds",
        "Blues",
        "Greens",
      ]);
      await expect(teamNames(ada.page)).toHaveText(["Reds", "Blues", "Greens"]);

      // Only the host has the team menu.
      await expect(
        ada.page.getByTestId("teams").getByRole("button", { name: /Blues/ }),
      ).toHaveCount(0);

      // An empty team goes without asking.
      const board = host.page.getByTestId("teams");
      await board.getByRole("button", { name: /Greens/ }).click();
      await host.page.getByRole("menu", { name: /Greens/ })
        .getByRole("menuitem").click();
      await expect(teamNames(host.page)).toHaveText(["Reds", "Blues"]);
      await expect(host.page.getByRole("alertdialog")).toHaveCount(0);

      // A team with players asks first, and names how many.
      await board.getByRole("button", { name: /Blues/ }).click();
      await host.page.getByRole("menu", { name: /Blues/ })
        .getByRole("menuitem").click();
      const ask = host.page.getByRole("alertdialog");
      await expect(ask).toContainText("Blues");
      await expect(ask).toContainText("2");
      await ask.getByRole("button").last().click();
      await expect(teamNames(host.page)).toHaveText(["Reds"]);

      // Ada sees it without reloading: no Blues, and both of them unassigned.
      await expect(teamNames(ada.page)).toHaveText(["Reds"], {
        timeout: 15_000,
      });
      const unassigned = ada.page.getByTestId("teams").getByRole("region");
      for (const name of ["Ada", "Hana"]) {
        await expect(unassigned.getByText(name, { exact: true })).toBeVisible();
      }
      await expect(readyRow(ada.page, "teams")).toHaveAttribute(
        "data-status",
        "blocked",
      );
    } finally {
      await host.context.close();
      await ada.context.close();
    }
  });

  test("a link that works no more, and a code that does not exist, say so", async ({ browser }) => {
    const dan = await player(browser, "Dan");
    try {
      await visit(dan.page, `${env.webUrl}/join/not-a-token-at-all-0000`);
      await expect(dan.page.getByTestId("invite-landing")).toHaveAttribute(
        "data-state",
        "invalid",
      );
      // The way on is to type the code.
      await visit(dan.page, `${env.webUrl}/join?code=ZZZ999`);
      await expect(dan.page.getByRole("textbox")).toHaveValue("ZZZ999");
      await dan.page.getByTestId("join-submit").getByRole("button").click();
      await expect(dan.page).toHaveURL(/\/join\?code=ZZZ999/);
      await expect(dan.page.getByRole("textbox")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
    } finally {
      await dan.context.close();
    }
  });

  test("an invite to a room whose game has started cannot be used", async ({ browser }) => {
    test.setTimeout(90_000);
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    const late = await player(browser, "Lee");
    try {
      const room = await createRoom(host);
      const api = host.session;
      const invite = await api.call<{ link: string }>(
        "POST",
        `/v1/rooms/${room.id}/invites`,
        { roomId: room.id, reset: false },
      );
      const token = /\/join\/([\w-]+)/.exec(invite.link)?.[1] ?? "";
      await ada.session.call("POST", `/v1/invites/${token}/accept`, {});
      const reds = await api.call<{ id: string }>(
        "POST",
        `/v1/rooms/${room.id}/teams`,
        { roomId: room.id, name: "Reds", color: "team-1" },
      );
      const blues = await api.call<{ id: string }>(
        "POST",
        `/v1/rooms/${room.id}/teams`,
        { roomId: room.id, name: "Blues", color: "team-2" },
      );
      for (const [who, team] of [[host, reds], [ada, blues]] as const) {
        await api.call(
          "PUT",
          `/v1/rooms/${room.id}/members/${who.session.account.userId}`,
          {
            roomId: room.id,
            userId: who.session.account.userId,
            teamId: team.id,
          },
        );
        await who.session.call("PUT", `/v1/rooms/${room.id}/readiness`, {
          roomId: room.id,
          ready: true,
          report: {
            client: "web",
            notifications: "granted",
            location: "while_open",
            appVersionSupported: true,
            offlinePack: "none",
            offlinePackMapVersionId: null,
            bundleMapVersionId: room.mapVersionId,
          },
        });
      }
      await api.call("POST", `/v1/rooms/${room.id}/start`, {
        roomId: room.id,
        confirmed: true,
        without: [],
      });

      await visit(late.page, `${env.webUrl}/join/${token}`);
      await expect(late.page.getByTestId("invite-landing")).toHaveAttribute(
        "data-state",
        "started",
      );
    } finally {
      await host.context.close();
      await ada.context.close();
      await late.context.close();
    }
  });

  test("notifications: the lobby offers them in a row, the primer explains, Not now leaves the row", async ({ browser }) => {
    const host = await player(browser, "Hana");
    try {
      const room = await createRoom(host);
      await visit(host.page, `${env.webUrl}/rooms/${room.id}`);
      await expect(host.page.getByTestId("lobby")).toBeVisible();

      // A browser asks from a gesture: the row is there, no sheet by itself.
      // (A headless browser may already say "denied".)
      const row = host.page.getByTestId("lobby-notifications");
      await expect(row).toHaveAttribute("data-state", /^(notAsked|denied)$/);
      await expect(host.page.getByRole("dialog")).toHaveCount(0);

      // The row opens the primer. "Not now" leaves the row.
      await row.getByRole("button").click();
      const sheet = host.page.getByRole("dialog");
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: /not now/i }).click();
      await expect(sheet).toHaveCount(0);
      await expect(row).toBeVisible();
    } finally {
      await host.context.close();
    }
  });
});
