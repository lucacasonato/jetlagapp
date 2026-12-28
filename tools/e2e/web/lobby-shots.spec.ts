// Pictures of removing a team in the lobby for the design review, in the three
// looks, at a phone and a desktop width. Off unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/lobby-remove-shots pnpm e2e:web -- --project=chromium lobby-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { ownSession, signIn } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { provision } from "../src/provision.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const clock = new SimClockClient(env.apiUrl);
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

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: removing a team`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      await clock.advance("PT10M");
      const userAgent = LOOKS[look];
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        ...(userAgent === undefined
          ? {}
          : { userAgent, deviceScaleFactor: 2, hasTouch: true }),
      });
      try {
        const signedIn = await signIn(context, env, mail, "Hana");
        const api = await ownSession(context, env, mail, signedIn.account);
        const { mapVersionId } = provision(api.account.userId);
        const room = await api.call<{ id: string }>("POST", "/v1/rooms", {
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
        const teams: string[] = [];
        for (const [name, color] of [["Reds", "team-1"], ["Blues", "team-2"]]) {
          const made = await api.call<{ id: string }>(
            "POST",
            `/v1/rooms/${room.id}/teams`,
            { roomId: room.id, name, color },
          );
          teams.push(made.id);
        }
        const userId = api.account.userId;
        await api.call("PUT", `/v1/rooms/${room.id}/members/${userId}`, {
          roomId: room.id,
          userId,
          teamId: teams[1],
        });

        const page = await context.newPage();
        await clock.advance("PT2M");
        await page.goto(`${env.webUrl}/rooms/${room.id}`);
        const board = page.getByTestId("teams");
        await expect(board).toBeVisible();
        for (const width of WIDTHS) {
          await page.setViewportSize({
            width,
            height: width === 390 ? 844 : 900,
          });
          const more = board.getByRole("button", { name: /Blues/ });
          await more.scrollIntoViewIfNeeded();
          await more.click();
          await expect(page.getByRole("menu")).toBeVisible();
          await shot(page, `01-menu-${look}-${width}`);
          await page.getByRole("menuitem").click();
          await expect(page.getByRole("alertdialog")).toBeVisible();
          await shot(page, `02-confirm-${look}-${width}`);
          await page.keyboard.press("Escape");
          await expect(page.getByRole("alertdialog")).toHaveCount(0);
        }
      } finally {
        await context.close();
      }
    });
  }
});
