// The admin CLI's device sign-in, approved on the web (CLI-06): the CLI's
// start call makes a code, an admin whose sign-in is no longer fresh types it
// under Profile > Admin sign-in, confirms with an email code (step-up), and
// the CLI's poll then gets its admin session.
//
// With `E2E_SHOTS_DIR` set it also takes the design-review pictures, at a
// phone and a desktop width, light and dark:
//
//   E2E_SHOTS_DIR=/tmp/CLI-06-shots pnpm e2e:web -- --project=chromium admin-approve.spec.ts
import { mkdirSync, readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  type APIRequestContext,
  expect,
  type Page,
  request as requests,
  test,
} from "@playwright/test";
import { signIn, uuidv7, WEB_CLIENT } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv, RATE_LIMIT_BYPASS } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { dataDir } from "../src/provision.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const clock = new SimClockClient(env.apiUrl);
const shots = process.env["E2E_SHOTS_DIR"];

const messageDir = fileURLToPath(
  new URL("../../../messages/en/", import.meta.url),
);
const catalog: Record<string, string> = {};
for (const file of ["profile", "common"]) {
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

/** Makes the account an admin, as `jetlag-server admin grant` does. */
function grantAdmin(userId: string): void {
  const db = new DatabaseSync(`${dataDir()}/main.db`);
  try {
    db.exec("PRAGMA busy_timeout = 10000");
    db.prepare(
      `INSERT INTO admin_users (id, user_id, created_at, scopes_json)
       VALUES (?, ?, ?, '["unlock"]')`,
    ).run(`adm_e2e_${userId.slice(-12)}`, userId, new Date().toISOString());
  } finally {
    db.close();
  }
}

/** A call of the admin CLI: public, no session, no cookie. */
async function cli<T>(
  request: APIRequestContext,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await request.post(`${env.apiUrl}${path}`, {
    headers: {
      "x-client": WEB_CLIENT,
      "idempotency-key": uuidv7(),
      [RATE_LIMIT_BYPASS.header]: RATE_LIMIT_BYPASS.token,
    },
    data: body ?? {},
  });
  return { status: response.status(), body: await response.json() as T };
}

async function shoot(page: Page, state: string): Promise<void> {
  if (shots === undefined) return;
  mkdirSync(shots, { recursive: true });
  for (const width of [390, 1280]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${shots}/${state}-${width}-${scheme}.png`,
      });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
}

test("an admin approves the CLI's code with a step-up, and the CLI gets its session", async ({ browser }) => {
  // The api limits sign-in mails per address on the sim clock.
  if ((await clock.now()).driver === "sim") await clock.advance("PT1M");
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  const session = await signIn(context, env, mail, "Admin");
  grantAdmin(session.account.userId);
  const terminal = await requests.newContext({ ignoreHTTPSErrors: true });

  // `deno task admin login`: the code it prints, and its secret.
  const start = await cli<{ userCode: string; deviceCode: string }>(
    terminal,
    "/v1/auth/admin/device",
  );
  expect(start.status).toBe(200);
  const { userCode, deviceCode } = start.body;
  expect(userCode).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);

  // The sign-in above was fresh. Later on, approving needs a step-up.
  await clock.advance("PT6M");

  const page = await context.newPage();
  await page.goto(`${env.webUrl}/profile`);
  await page.getByTestId("profile-admin").getByText(t("profile.row.admin"))
    .click();
  await expect(page).toHaveURL(/\/profile\/admin$/);
  const field = page.getByLabel(t("profile.admin.codeLabel"));
  await expect(field).toBeVisible();
  await shoot(page, "1-enter");

  // Pasted as the CLI prints it, dash included: all eight cells fill.
  await field.fill(userCode);
  await expect(field).toHaveValue(userCode.replace("-", ""));
  // Typed as a person might: lower case, without the dash.
  await field.fill(userCode.replace("-", "").toLowerCase());
  await expect(field).toHaveValue(userCode.replace("-", ""));
  await page.getByRole("button", { name: t("profile.admin.approve") }).click();

  await expect(page.getByText(t("profile.admin.stepUpTitle"))).toBeVisible();
  await shoot(page, "2-step-up");
  const known = await mail.knownIds(session.account.email);
  await page.getByRole("button", { name: t("profile.admin.useEmail") }).click();
  const emailField = page.getByLabel(t("profile.admin.emailCodeLabel"));
  await expect(emailField).toBeVisible();
  const { code } = await mail.waitForCode(session.account.email, {
    ignore: known,
  });
  await shoot(page, "3-email-code");
  await emailField.fill(code);
  await page.getByRole("button", { name: t("profile.admin.confirm") }).click();

  await expect(page.getByText(t("profile.admin.approvedTitle"))).toBeVisible();
  await expect(page.getByText(userCode)).toBeVisible();
  await shoot(page, "4-approved");

  // The CLI's next poll gets its admin session.
  const token = await cli<{ accessToken: string; scopes: string[] }>(
    terminal,
    "/v1/auth/admin/device/token",
    { deviceCode },
  );
  expect(token.status).toBe(200);
  expect(token.body.accessToken).toEqual(expect.any(String));
  expect(token.body.scopes).toEqual(["unlock"]);
  await terminal.dispose();
  await context.close();
});

test("an account that is no admin has no admin row and cannot approve", async ({ browser }) => {
  if ((await clock.now()).driver === "sim") await clock.advance("PT1M");
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  await signIn(context, env, mail, "Player");
  const page = await context.newPage();
  await page.goto(`${env.webUrl}/profile`);
  await expect(page.getByTestId("profile-card")).toBeVisible();
  await expect(page.getByTestId("profile-admin")).toHaveCount(0);

  await page.goto(`${env.webUrl}/profile/admin`);
  await expect(page.getByText(t("profile.admin.notAdminTitle"))).toBeVisible();
  await expect(page.getByLabel(t("profile.admin.codeLabel"))).toHaveCount(0);
  await shoot(page, "5-not-admin");
  await page.getByRole("button", { name: t("profile.admin.backToProfile") })
    .click();
  await expect(page).toHaveURL(/\/profile$/);
  await context.close();
});
