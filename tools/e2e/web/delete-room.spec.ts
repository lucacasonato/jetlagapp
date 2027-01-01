// Deleting a room and leaving one, in the lobby (03 §4.4): the host holds
// "Delete room" while a second player waits in the lobby, and that player is
// sent back to the games list with a note. A player who is not the host
// leaves. A game that has started cannot be deleted. Copy is draft, so the
// checks use test ids and roles, and read names from the page.
import {
  type Browser,
  type BrowserContext,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { ApiError, ownSession, type Session, signIn } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { holdConfirm } from "../src/game-setup.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { provision } from "../src/provision.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);

interface Player {
  context: BrowserContext;
  session: Session;
  page: Page;
}

async function player(browser: Browser, name: string): Promise<Player> {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const signedIn = await signIn(context, env, mail, name);
  const session = await ownSession(context, env, mail, signedIn.account);
  return { context, session, page: await context.newPage() };
}

/** A room of the host with `guest` joined, made through the api. */
async function roomWith(
  host: Player,
  guest: Player,
): Promise<{ id: string; token: string; mapVersionId: string }> {
  const { mapVersionId } = provision(host.session.account.userId);
  const room = await host.session.call<{ id: string }>("POST", "/v1/rooms", {
    name: "Monaco weekend",
    mapVersionId,
    size: "S",
    units: "metric",
    timeZone: "Europe/Monaco",
    schedule: { days: [], hardOutAt: null, hardOutRunPolicy: "score_as_found" },
  });
  const invite = await host.session.call<{ link: string }>(
    "POST",
    `/v1/rooms/${room.id}/invites`,
    { roomId: room.id, reset: false },
  );
  const token = /\/join\/([\w-]+)/.exec(invite.link)?.[1] ?? "";
  await guest.session.call("POST", `/v1/invites/${token}/accept`, {});
  return { id: room.id, token, mapVersionId };
}

/** Opens the room settings from the lobby, where the host's delete is. */
async function openSettings(page: Page): Promise<void> {
  await page.getByTestId("room-settings").getByRole("button").first().click();
  await page.getByTestId("open-settings").getByRole("button").click();
  await expect(page.getByTestId("room-settings-page")).toBeVisible();
}

test.describe("delete and leave a room", () => {
  test("the host deletes the room: the other player is sent back with a notice", async ({ browser }) => {
    test.setTimeout(120_000);
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    try {
      const room = await roomWith(host, ada);
      const lobby = `${env.webUrl}/rooms/${room.id}`;
      await host.page.goto(lobby);
      await ada.page.goto(lobby);
      await expect(host.page.getByTestId("lobby")).toBeVisible();
      await expect(ada.page.getByTestId("lobby")).toBeVisible();

      // The host has no delete in the lobby: it is in the room settings. The
      // member has "Leave room" at the end of the lobby.
      await expect(host.page.getByTestId("leave-room")).toHaveCount(0);
      await expect(ada.page.getByTestId("leave-room")).toBeVisible();
      await openSettings(host.page);
      await expect(host.page.getByTestId("room-danger")).toBeVisible();

      // A press opens the confirm sheet and deletes nothing: the room goes
      // only when the control is held.
      await host.page.getByTestId("delete-room").click();
      await expect(host.page.getByTestId("confirm-sheet")).toBeVisible();
      await host.page.getByTestId("confirm-hold").getByRole("button").press(
        "Enter",
      );
      await expect(host.page.getByTestId("room-settings-page")).toBeVisible();
      await holdConfirm(host.page.getByTestId("confirm-hold"));

      // The host is back at the games list, and the room is not in it.
      await expect(host.page.getByTestId("games-home")).toBeVisible();
      await expect(host.page.getByTestId("games-notice")).toContainText(
        "Monaco weekend",
      );
      await expect(host.page.getByTestId("room-card")).toHaveCount(0);
      await expect(host.page.getByTestId("games-upcoming")).toHaveCount(0);

      // The other player is sent back too, with a note that names the room.
      await expect(ada.page.getByTestId("games-home")).toBeVisible({
        timeout: 20_000,
      });
      await expect(ada.page.getByTestId("games-notice")).toContainText(
        "Monaco weekend",
      );
      await expect(ada.page.getByTestId("games-upcoming")).toHaveCount(0);
      await ada.page.getByTestId("games-notice").getByRole("button").click();
      await expect(ada.page.getByTestId("games-notice")).toHaveCount(0);

      // The lobby is gone for both, and the old link says why.
      for (const who of [host, ada]) {
        const read = await who.session.call("GET", `/v1/rooms/${room.id}`)
          .catch((error: unknown) => error);
        expect(read).toBeInstanceOf(ApiError);
        expect((read as ApiError).status).toBe(410);
      }
      const late = await player(browser, "Lee");
      try {
        await late.page.goto(`${env.webUrl}/join/${room.token}`);
        await expect(late.page.getByTestId("invite-landing")).toHaveAttribute(
          "data-state",
          "deleted",
        );
      } finally {
        await late.context.close();
      }
    } finally {
      await host.context.close();
      await ada.context.close();
    }
  });

  test("a member leaves the room and the host's lobby carries on", async ({ browser }) => {
    test.setTimeout(120_000);
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    try {
      const room = await roomWith(host, ada);
      const lobby = `${env.webUrl}/rooms/${room.id}`;
      await host.page.goto(lobby);
      await ada.page.goto(lobby);
      await expect(host.page.getByTestId("teams")).toContainText("2");

      await ada.page.getByTestId("leave-room-row").click();
      await expect(ada.page.getByTestId("confirm-sheet")).toBeVisible();
      await holdConfirm(ada.page.getByTestId("confirm-hold"));

      await expect(ada.page.getByTestId("games-home")).toBeVisible();
      await expect(ada.page.getByTestId("games-notice")).toContainText(
        "Monaco weekend",
      );
      await expect(ada.page.getByTestId("room-card")).toHaveCount(0);
      await expect(ada.page.getByTestId("games-upcoming")).toHaveCount(0);

      // The host's lobby is still there with one player fewer.
      await expect(host.page.getByTestId("lobby")).toBeVisible();
      await expect(host.page.getByTestId("teams")).toContainText("1", {
        timeout: 20_000,
      });
      await expect(host.page.getByTestId("teams")).not.toContainText("Ada");
    } finally {
      await host.context.close();
      await ada.context.close();
    }
  });

  test("a game that has started cannot be deleted", async ({ browser }) => {
    test.setTimeout(120_000);
    const host = await player(browser, "Hana");
    const ada = await player(browser, "Ada");
    try {
      const room = await roomWith(host, ada);
      const api = host.session;
      const teams: string[] = [];
      for (const [name, color] of [["Reds", "team-1"], ["Blues", "team-2"]]) {
        const made = await api.call<{ id: string }>(
          "POST",
          `/v1/rooms/${room.id}/teams`,
          { roomId: room.id, name, color },
        );
        teams.push(made.id);
      }
      for (const [who, team] of [[host, teams[0]], [ada, teams[1]]] as const) {
        const userId = who.session.account.userId;
        await api.call("PUT", `/v1/rooms/${room.id}/members/${userId}`, {
          roomId: room.id,
          userId,
          teamId: team,
        });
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

      // The host is refused, and so is a member.
      for (const [who, status] of [[host, 409], [ada, 403]] as const) {
        const refused = await who.session.call(
          "DELETE",
          `/v1/rooms/${room.id}`,
          { roomId: room.id },
        ).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(ApiError);
        expect((refused as ApiError).status).toBe(status);
      }
      // The room is still a game, and the lobby address opens it.
      await host.page.goto(`${env.webUrl}/rooms/${room.id}`);
      await expect(host.page).toHaveURL(`${env.webUrl}/games/${room.id}`);
      await expect(host.page.getByTestId("games-home")).toHaveCount(0);
    } finally {
      await host.context.close();
      await ada.context.close();
    }
  });
});
