// Pictures of deleting and leaving a room for the design review, in the three
// looks, at a phone and a desktop width, light and dark. Off unless
// `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/delete-room-shots pnpm e2e:web -- --project=chromium delete-room-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ownSession, signIn } from "../src/accounts.ts";
import { e2eEnv } from "../src/env.ts";
import { holdConfirm } from "../src/game-setup.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { provision } from "../src/provision.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const dir = process.env["E2E_SHOTS_DIR"];

const LOOKS = {
  web: undefined,
  ios:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
} as const;
type Look = keyof typeof LOOKS;

const WIDTHS = [390, 1280] as const;
const SCHEMES = ["light", "dark"] as const;

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");

  for (const look of Object.keys(LOOKS) as Look[]) {
    for (const scheme of SCHEMES) {
      test(`${look} ${scheme}: delete and leave`, async ({ browser }) => {
        test.setTimeout(120_000);
        mkdirSync(dir!, { recursive: true });
        const userAgent = LOOKS[look];
        const options = {
          ignoreHTTPSErrors: true,
          colorScheme: scheme,
          ...(userAgent === undefined
            ? {}
            : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
        };
        const hostContext = await browser.newContext(options);
        const guestContext = await browser.newContext(options);
        try {
          const hostIn = await signIn(hostContext, env, mail, "Hana");
          const host = await ownSession(hostContext, env, mail, hostIn.account);
          const guestIn = await signIn(guestContext, env, mail, "Ada");
          const guest = await ownSession(
            guestContext,
            env,
            mail,
            guestIn.account,
          );
          const { mapVersionId } = provision(host.account.userId);
          const makeRoom = async () => {
            const made = await host.call<{ id: string }>("POST", "/v1/rooms", {
              name: "Monaco weekend",
              mapVersionId,
              size: "S",
              units: "metric",
              timeZone: "Europe/Monaco",
              schedule: {
                days: [],
                hardOutAt: null,
                hardOutRunPolicy: "score_as_found",
              },
            });
            return made;
          };
          const room = await makeRoom();
          const invite = await host.call<{ link: string }>(
            "POST",
            `/v1/rooms/${room.id}/invites`,
            { roomId: room.id, reset: false },
          );
          const token = /\/join\/([\w-]+)/.exec(invite.link)?.[1] ?? "";
          await guest.call("POST", `/v1/invites/${token}/accept`, {});

          const hostPage = await hostContext.newPage();
          const guestPage = await guestContext.newPage();
          for (const width of WIDTHS) {
            const size = { width, height: width === 390 ? 844 : 900 };
            await hostPage.setViewportSize(size);
            await guestPage.setViewportSize(size);
            for (
              const [who, page] of [["host", hostPage], [
                "member",
                guestPage,
              ]] as const
            ) {
              if (who === "host") {
                // The host's delete is the last section of the settings.
                await page.goto(`${env.webUrl}/rooms/${room.id}/settings`);
                await expect(page.getByTestId("room-danger")).toBeVisible();
                await page.getByTestId("room-danger").scrollIntoViewIfNeeded();
              } else {
                // The member's row ends the lobby, above the pinned foot.
                await page.goto(`${env.webUrl}/rooms/${room.id}`);
                const row = page.getByTestId("leave-room");
                await row.scrollIntoViewIfNeeded();
              }
              await shot(page, `01-${who}-row-${look}-${scheme}-${width}`);
            }
          }
          // Part of a hold, the control filling. Each picture uses a room of
          // its own, because a hold that lands deletes it.
          for (const width of WIDTHS) {
            const spare = await makeRoom();
            await hostPage.setViewportSize({
              width,
              height: width === 390 ? 844 : 900,
            });
            await hostPage.goto(`${env.webUrl}/rooms/${spare.id}/settings`);
            await hostPage.getByTestId("delete-room").click();
            await expect(hostPage.getByTestId("confirm-sheet")).toBeVisible();
            await hostPage.waitForTimeout(600);
            await hostPage.screenshot({
              path: `${dir}/02-host-confirm-${look}-${scheme}-${width}.png`,
            });
            const button = hostPage.getByTestId("confirm-hold").getByRole(
              "button",
            );
            await button.focus();
            await hostPage.keyboard.down("Enter");
            await hostPage.waitForTimeout(250);
            await hostPage.screenshot({
              path: `${dir}/03-host-hold-${look}-${scheme}-${width}.png`,
            });
            await hostPage.keyboard.up("Enter");
            await hostPage.waitForTimeout(1200);
          }
          // The member's confirm sheet, at rest.
          for (const width of WIDTHS) {
            await guestPage.setViewportSize({
              width,
              height: width === 390 ? 844 : 900,
            });
            await guestPage.goto(`${env.webUrl}/rooms/${room.id}`);
            await guestPage.getByTestId("leave-room-row").click();
            await expect(guestPage.getByTestId("confirm-sheet")).toBeVisible();
            await shot(
              guestPage,
              `02-member-confirm-${look}-${scheme}-${width}`,
            );
          }
          await hostPage.setViewportSize({ width: 390, height: 844 });
          await guestPage.setViewportSize({ width: 390, height: 844 });
          await guestPage.goto(`${env.webUrl}/rooms/${room.id}`);
          await hostPage.goto(`${env.webUrl}/rooms/${room.id}/settings`);
          await hostPage.getByTestId("delete-room").click();
          await holdConfirm(hostPage.getByTestId("confirm-hold"));
          await expect(hostPage.getByTestId("games-notice")).toBeVisible();
          await shot(hostPage, `04-host-notice-${look}-${scheme}-390`);
          await expect(guestPage.getByTestId("games-notice")).toBeVisible({
            timeout: 20_000,
          });
          await shot(guestPage, `05-member-notice-${look}-${scheme}-390`);
          await guestPage.setViewportSize({ width: 1280, height: 900 });
          await shot(guestPage, `05-member-notice-${look}-${scheme}-1280`);
          await hostPage.setViewportSize({ width: 1280, height: 900 });
          await shot(hostPage, `04-host-notice-${look}-${scheme}-1280`);
        } finally {
          await hostContext.close();
          await guestContext.close();
        }
      });
    }
  }
});
