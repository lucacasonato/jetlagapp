// Pictures of the sign-in flow for the design review (SCR-01b): every screen
// in the three looks, at a phone width and desktop widths, light and dark. Off
// unless `E2E_SHOTS_DIR` is set:
//
//   E2E_SHOTS_DIR=/tmp/SCR-01b-shots pnpm e2e:web -- --project=chromium sign-in-shots.spec.ts
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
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

const SIZES: Record<Look, readonly (readonly [number, number])[]> = {
  web: [[390, 844], [1280, 800], [2560, 1440]],
  ios: [[390, 844], [1280, 800]],
  android: [[390, 844], [1280, 800]],
};

async function shoot(page: Page, look: Look, state: string): Promise<void> {
  for (const [width, height] of SIZES[look]) {
    for (const scheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      // No hover left over from the last press.
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await page.screenshot({
        path: `${dir}/${state}-${look}-${width}-${scheme}.png`,
        caret: "initial",
      });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test.describe("pictures", () => {
  test.skip(dir === undefined, "set E2E_SHOTS_DIR to take pictures");
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "pictures come from Chromium",
  );
  test.setTimeout(240_000);

  for (const look of Object.keys(LOOKS) as Look[]) {
    test(`${look}: welcome to the name`, async ({ browser }) => {
      mkdirSync(dir!, { recursive: true });
      if ((await clock.now()).driver === "sim") await clock.advance("PT1H");
      const userAgent = LOOKS[look];
      const context = await browser.newContext({
        ignoreHTTPSErrors: true,
        deviceScaleFactor: 2,
        viewport: { width: 390, height: 844 },
        ...(userAgent === undefined ? {} : { userAgent, hasTouch: true }),
      });
      const page = await context.newPage();
      const to = `shots-${look}-${Date.now()}@example.test`;

      await page.goto(`${env.webUrl}/welcome`);
      await expect(page.getByTestId("welcome")).toBeVisible();
      await page.waitForTimeout(1200);
      await shoot(page, look, "1-welcome");

      await page.getByRole("button", { name: "Get started" }).click();
      await expect(page.getByTestId("sign-in")).toBeVisible();
      await shoot(page, look, "2-methods");

      await page.getByRole("button", { name: "Continue with email" }).click();
      await expect(page.getByTestId("sign-in-email")).toBeVisible();
      await shoot(page, look, "3-email");

      const known = await mail.knownIds(to);
      await page.getByLabel("Email address").fill(to);
      await page.getByRole("button", { name: "Send code" }).click();
      await expect(page.getByTestId("sign-in-code")).toBeVisible();
      await shoot(page, look, "4-code");

      // A limit on sending, as the api says it.
      await page.route("**/v1/auth/email/start", (route) =>
        route.fulfill({
          status: 429,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "/problems/rate_limit",
            status: 429,
            code: "rate_limit.exceeded",
            params: { retryAfter: 600 },
            requestId: "shots",
          }),
        }));
      await page.evaluate(() => {
        for (const store of [localStorage, sessionStorage]) {
          const text = store.getItem("jl.signIn.pending");
          if (text === null) continue;
          const pending = JSON.parse(text) as Record<string, string>;
          pending["resendAvailableAt"] = "2000-01-01T00:00:00Z";
          store.setItem("jl.signIn.pending", JSON.stringify(pending));
        }
      });
      await page.reload();
      await page.getByRole("button", { name: "Send a new code", exact: true })
        .click();
      await expect(page.getByText(/^Too many codes sent/)).toBeVisible();
      await expect(page.getByRole("button", { name: /^Send a new code in / }))
        .toBeDisabled();
      await shoot(page, look, "5-code-limited");
      await page.unroute("**/v1/auth/email/start");

      const { code } = await mail.waitForCode(to, { ignore: known });
      await page.getByLabel("Code from the email").fill(code);
      await expect(page.getByTestId("sign-in-passkey")).toBeVisible();
      await shoot(page, look, "6-passkey");

      await page.getByRole("button", { name: "Not now" }).click();
      await expect(page.getByTestId("sign-in-profile")).toBeVisible();
      await shoot(page, look, "7-profile");

      if (look !== "web") {
        // The keyboard as iOS 26 opens it: the layout viewport keeps its
        // height and only the visual viewport shrinks. A grey block stands in
        // for the keyboard.
        const typing = await context.newPage();
        await typing.addInitScript(() => {
          const KEYBOARD = 336;
          let open = false;
          const viewport = new EventTarget();
          Object.defineProperties(viewport, {
            height: { get: () => innerHeight - (open ? KEYBOARD : 0) },
            width: { get: () => innerWidth },
            offsetTop: { get: () => 0 },
            offsetLeft: { get: () => 0 },
            scale: { get: () => 1 },
          });
          Object.defineProperty(globalThis, "visualViewport", {
            value: viewport,
          });
          (globalThis as Record<string, unknown>)["openKeyboard"] = () => {
            open = true;
            const keys = document.createElement("div");
            keys.style.cssText =
              `position:fixed;inset:auto 0 0 0;height:${KEYBOARD}px;background:#8e939c;opacity:.85;z-index:99`;
            document.body.append(keys);
            viewport.dispatchEvent(new Event("resize"));
          };
        });
        await typing.goto(`${env.webUrl}/sign-in/profile`);
        // The screen focuses the field on arrival.
        const field = typing.getByLabel("Display name");
        await expect(field).toBeFocused();
        await typing.evaluate(() =>
          (globalThis as unknown as { openKeyboard(): void }).openKeyboard()
        );
        const button = typing.getByRole("button", { name: "Continue" });
        await expect(button).toBeInViewport();
        const box = await button.boundingBox();
        expect(box!.y + box!.height).toBeLessThan(844 - 336);
        for (const scheme of ["light", "dark"] as const) {
          await typing.emulateMedia({ colorScheme: scheme });
          await typing.waitForTimeout(300);
          await typing.screenshot({
            path: `${dir}/8-profile-keyboard-${look}-390-${scheme}.png`,
            caret: "initial",
          });
        }
      }
      await context.close();
    });
  }
});
