// Onboarding and sign-in in the web app against the local stack (SCR-01; 03 §3,
// 05 §5.3, §17.4): the email code, the passkey (Chromium's virtual
// authenticator), the magic link, Apple and Google through the dev issuer, the
// profile step and the permission primer.
//
// Copy is draft and changes, so the steps find buttons and fields by the text
// of the catalog (`t()`), not by words written here.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { sendCode } from "../src/accounts.ts";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { VirtualAuthenticator } from "../src/webauthn.ts";

const env = e2eEnv();
const mail = new MailpitClient(env.mailpitUrl);
const clock = new SimClockClient(env.apiUrl);

const messageDir = fileURLToPath(
  new URL("../../../messages/en/", import.meta.url),
);
const catalog: Record<string, string> = {};
for (const file of ["onboarding", "primer", "common", "unlock"]) {
  Object.assign(
    catalog,
    JSON.parse(readFileSync(`${messageDir}${file}.json`, "utf8")),
  );
}

/** The text of a catalog message without parameters. */
function t(key: string): string {
  const text = catalog[key];
  if (text === undefined) throw new Error(`no message ${key}`);
  return text;
}

const exact = (key: string) => new RegExp(`^${escape(t(key))}$`);

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "Send a new code in 0:30": the resend button while it counts down. */
const counting = new RegExp(
  `^${escape(t("onboarding.otp.resendIn").split("{")[0]!)}\\W?\\d+:\\d\\d\\W?$`,
);

// The api limits sensitive routes to 30 a minute for one address, counted on
// the sim clock, which stands still. Every test starts a minute later. The Apple
// and Google tests come first: the dev issuer signs with the system clock, so
// they only work while the sim clock is close to it.
test.beforeEach(async () => {
  if ((await clock.now()).driver === "sim") await clock.advance("PT1M");
});

let counter = 0;
function address(label: string): string {
  counter += 1;
  return `${label}-${Date.now()}-${counter}@example.test`;
}

/** Types the code that was mailed to `to` into the open code screen. */
async function enterMailedCode(page: Page, to: string, known: Set<string>) {
  const { code } = await mail.waitForCode(to, { ignore: known });
  await page.getByLabel(t("onboarding.otp.label")).fill(code);
}

/** From Welcome to the code screen, for a new or a known address. */
async function startEmailSignIn(page: Page, to: string): Promise<Set<string>> {
  const known = await mail.knownIds(to);
  await page.goto(`${env.webUrl}/welcome`);
  await page.getByRole("button", {
    name: exact("onboarding.welcome.getStarted"),
  })
    .click();
  await page.getByRole("button", { name: exact("onboarding.signIn.email") })
    .click();
  await page.getByLabel(t("onboarding.email.label")).fill(to);
  await page.getByRole("button", { name: exact("onboarding.email.send") })
    .click();
  await expect(page.getByTestId("sign-in-code")).toBeVisible();
  return known;
}

/**
 * Goes on from the passkey offer (A6) without a passkey: "Not now", or
 * "Continue" where the browser cannot make one (WebKit on Linux has no
 * WebAuthn).
 */
async function skipPasskey(page: Page) {
  const step = page.getByTestId("sign-in-passkey");
  await expect(step).toBeVisible();
  await step.getByRole("button", {
    name: new RegExp(
      `^(${escape(t("onboarding.passkey.skip"))}|${
        escape(t("onboarding.passkey.continueWithout"))
      })$`,
    ),
  }).click();
}

async function giveName(page: Page, name: string) {
  await expect(page.getByTestId("sign-in-profile")).toBeVisible();
  await page.getByLabel(t("onboarding.profile.label")).fill(name);
  await page.getByRole("button", { name: exact("onboarding.profile.continue") })
    .click();
}

/** After the name: "no" to "Do you own the game?" and on past the explanation. */
async function skipUnlock(page: Page) {
  await page.getByRole("button", { name: exact("unlock.own.no") }).click();
  await page.getByRole("button", { name: exact("unlock.skipped.done") })
    .click();
}

/** Home is where a finished sign-in ends: the app shell with its tabs. */
async function expectHome(page: Page) {
  await expect(page).toHaveURL(`${env.webUrl}/`);
  await expect(page.getByRole("navigation")).toBeVisible();
}

/** Opens the dev issuer's chooser from the sign-in screen and picks a person. */
async function signInWithProvider(
  page: Page,
  provider: "apple" | "google",
  person: RegExp,
) {
  await page.goto(`${env.webUrl}/welcome`);
  await page.getByRole("button", {
    name: exact("onboarding.welcome.getStarted"),
  })
    .click();
  await page.getByRole("button", {
    name: exact(`onboarding.social.${provider}`),
  })
    .click();
  // The dev issuer lists fixture accounts (05 §17.4).
  await expect(page).toHaveURL(new RegExp(`/${provider}/authorize\\?`));
  await page.getByRole("link", { name: person }).click();
}

/**
 * A new account lands on the profile step and a known one on home. The
 * fixtures are fixed people and the stack outlives a browser project, so the
 * first project sees the first and the others the second.
 */
async function afterProvider(page: Page): Promise<"profile" | "home"> {
  const profile = page.getByTestId("sign-in-profile");
  await expect(profile.or(page.getByRole("navigation"))).toBeVisible();
  return (await profile.isVisible()) ? "profile" : "home";
}

test.describe("Apple and Google", () => {
  // The dev issuer signs tokens with the system clock, and the api checks them
  // against its sim clock, which stands still. Bring the sim clock up to the
  // real time. A suite that moved it far ahead (the smoke flow does) leaves
  // tokens that are already expired: skip then.
  test.beforeEach(async () => {
    const { now } = await clock.now();
    const sim = Date.parse(now);
    if (sim < Date.now()) await clock.advanceTo(new Date().toISOString());
    test.skip(
      sim - Date.now() > 8 * 60_000,
      "the sim clock was moved far ahead: the dev issuer's tokens are already expired",
    );
  });

  test("Apple: the token and the authorization code reach the api", async ({ page }) => {
    // The client sends a `Request` object, whose body Playwright cannot read.
    await page.addInitScript(() => {
      const w = globalThis as unknown as { __apple: string[] };
      w.__apple = [];
      const original = globalThis.fetch.bind(globalThis);
      globalThis.fetch = async (input, init) => {
        if (input instanceof Request && input.url.endsWith("/v1/auth/apple")) {
          w.__apple.push(await input.clone().text());
        }
        return await original(input, init);
      };
    });
    await signInWithProvider(page, "apple", /grace@example\.test/);
    const next = await afterProvider(page);
    const bodies = await page.evaluate(() =>
      (globalThis as unknown as { __apple: string[] }).__apple
    );
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]!)).toMatchObject({
      idToken: expect.any(String),
      authorizationCode: expect.stringMatching(/^dev-code-/),
      nonce: expect.any(String),
    });
    // The token was in the address once, and is not any more.
    expect(page.url()).not.toContain("id_token");

    if (next === "profile") {
      await giveName(page, "Grace Hopper");
      await skipUnlock(page);
    }
    await expectHome(page);
    await page.reload();
    await expectHome(page);
  });

  test("Google: the name of a new account is offered and can be changed", async ({ page }) => {
    await signInWithProvider(page, "google", /Ada Lovelace/);
    if ((await afterProvider(page)) === "profile") {
      const field = page.getByLabel(t("onboarding.profile.label"));
      await expect(field).toHaveValue("Ada Lovelace");
      await field.fill("Ada L.");
      await page.getByRole("button", {
        name: exact("onboarding.profile.continue"),
      })
        .click();
      await skipUnlock(page);
    }
    await expectHome(page);
  });

  test("an account with no verified email is not signed in", async ({ page }) => {
    await signInWithProvider(page, "google", /Unverified Una/);
    await expect(page.getByTestId("sign-in-status")).toBeVisible();
    await expect(page.getByText(t("onboarding.social.noEmail"))).toBeVisible();
    // No session was kept: the app still sends the visitor to Welcome.
    await page.goto(`${env.webUrl}/`);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
  });

  test("a callback with no trip behind it fails and offers the way back", async ({ page }) => {
    await page.goto(`${env.webUrl}/auth/social/callback#id_token=x&state=y`);
    await expect(page.getByTestId("sign-in-status")).toBeVisible();
    await expect(page).toHaveURL(`${env.webUrl}/auth/social/callback`);
    await page.getByRole("button", { name: exact("onboarding.link.back") })
      .click();
    await expect(page).toHaveURL(`${env.webUrl}/sign-in`);
  });
});

test.describe("email code", () => {
  test("a wrong code says so and keeps the screen", async ({ page }) => {
    const to = address("wrong");
    const known = await startEmailSignIn(page, to);
    const { code } = await mail.waitForCode(to, { ignore: known });
    const wrong = code === "000000" ? "111111" : "000000";
    const field = page.getByLabel(t("onboarding.otp.label"));
    await field.fill(wrong);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByTestId("sign-in-code")).toBeVisible();
    // A new code cannot be asked for at once: the button counts down.
    await expect(page.getByRole("button", { name: counting })).toBeDisabled();
  });

  test("a new address verifies, skips the passkey and gives a name", async ({ page }) => {
    const to = address("ada");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);

    // Passkeys are offered once, after the code (A6). Skipping is allowed.
    await expect(page.getByTestId("sign-in-passkey")).toBeVisible();
    await skipPasskey(page);

    await giveName(page, "Ada Lovelace");
    await skipUnlock(page);
    await expectHome(page);

    // The session survives a reload: the refresh cookie is traded for tokens.
    await page.reload();
    await expectHome(page);
    // Sign-in screens have nothing for a signed-in visitor.
    await page.goto(`${env.webUrl}/sign-in`);
    await expectHome(page);
  });
});

test.describe("email code, more cases", () => {
  // The flows do not differ by browser, and the api limits sign-in mails per
  // hour (05 §5.5): these run once.
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "covered once, in Chromium",
  );

  test("an empty name is refused before anything is sent", async ({ page }) => {
    const to = address("blank");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);
    await skipPasskey(page);
    await giveName(page, "   ");
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
    await expect(page.getByLabel(t("onboarding.profile.label")))
      .toHaveAttribute(
        "aria-invalid",
        "true",
      );
  });

  test("an account without a name is sent to the profile step", async ({ page }) => {
    const to = address("later");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);
    await skipPasskey(page);
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
    // Leaving for the games list does not skip it.
    await page.goto(`${env.webUrl}/`);
    await expect(page).toHaveURL(`${env.webUrl}/sign-in/profile`);
  });

  test("the name step can sign out, to use another account", async ({ page }) => {
    const to = address("wrongaccount");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);
    await skipPasskey(page);
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
    await page.getByRole("button", {
      name: exact("onboarding.profile.otherAccount"),
    })
      .click();
    await expect(page.getByTestId("welcome")).toBeVisible();
    // Signed out: the app is closed until someone signs in again.
    await page.goto(`${env.webUrl}/`);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
  });

  test("a new code over the limit says so at once and counts down", async ({ page }) => {
    const to = address("limit");
    await startEmailSignIn(page, to);
    // Two more codes to the same address use up its three per 15 minutes.
    for (let i = 0; i < 2; i++) await sendCode(page.request, env, to);
    // The page's own cooldown is over.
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
    const resend = page.getByRole("button", {
      name: exact("onboarding.otp.resend"),
    });
    await expect(resend).toBeEnabled();
    await resend.click();
    // No waiting out the client's retries: the limit shows straight away,
    // and the button counts down to when it works again.
    await expect(page.getByText(exact("onboarding.otp.resendLimited")))
      .toBeVisible({ timeout: 3_000 });
    await expect(page.getByRole("button", { name: counting })).toBeDisabled();
  });

  test("a deep link is kept through sign-in and used after the name", async ({ page }) => {
    const to = address("invited");
    const known = await mail.knownIds(to);
    await page.goto(`${env.webUrl}/join/abc123`);
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
    // Welcome says why the person is here.
    await expect(page.getByText(t("onboarding.welcome.invitedTitle")))
      .toBeVisible();
    await page.getByRole("button", {
      name: exact("onboarding.welcome.getStarted"),
    })
      .click();
    await page.getByRole("button", { name: exact("onboarding.signIn.email") })
      .click();
    await page.getByLabel(t("onboarding.email.label")).fill(to);
    await page.getByRole("button", { name: exact("onboarding.email.send") })
      .click();
    await enterMailedCode(page, to, known);
    await skipPasskey(page);
    await giveName(page, "Grace");
    await expect(page).toHaveURL(`${env.webUrl}/join/abc123`);
  });
});

/** The link in a sign-in email, as a path on the web app. */
async function linkPath(to: string, known: Set<string>): Promise<string> {
  const { mail: message } = await mail.waitForCode(to, { ignore: known });
  const found = /\/auth\/link\/([A-Za-z0-9_.-]+)/.exec(
    `${message.text}\n${message.html}`,
  );
  if (found === null) throw new Error("no sign-in link in the mail");
  return `/auth/link/${found[1]}`;
}

test.describe("magic link", () => {
  test("the browser that asked for the code is signed in without a question", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "covered once, in Chromium");
    const to = address("link-same");
    const known = await startEmailSignIn(page, to);
    const path = await linkPath(to, known);
    // A second tab of the same browser, as when the mail app opens the link.
    const tab = await context.newPage();
    await tab.goto(`${env.webUrl}${path}`);
    await expect(tab.getByTestId("sign-in-passkey")).toBeVisible();
    await skipPasskey(tab);
    await giveName(tab, "Linus");
    await skipUnlock(tab);
    await expectHome(tab);
  });

  test("the tab waiting on the code moves on when the link signs in another tab", async ({ page, context }) => {
    const to = address("link-waiting");
    const known = await startEmailSignIn(page, to);
    const path = await linkPath(to, known);
    const tab = await context.newPage();
    await tab.goto(`${env.webUrl}${path}`);
    await expect(tab.getByTestId("sign-in-passkey")).toBeVisible();
    // Nothing was typed in the first tab: it took the session from the cookie
    // and is at the same step.
    await expect(page.getByTestId("sign-in-passkey")).toBeVisible();
    await expect(page).toHaveURL(`${env.webUrl}/sign-in/passkey`);
    await skipPasskey(page);
    await giveName(page, "Grace");
    await skipUnlock(page);
    await expectHome(page);
  });

  test("another device is asked first and only signs in when it agrees", async ({ page, browser }) => {
    const to = address("link-other");
    const known = await startEmailSignIn(page, to);
    const path = await linkPath(to, known);

    const other = await browser.newContext({ ignoreHTTPSErrors: true });
    const there = await other.newPage();
    await there.goto(`${env.webUrl}${path}`);
    await expect(there.getByTestId("sign-in-status")).toBeVisible();
    // Opening the link changed nothing: the question comes first.
    await expect(
      there.getByRole("button", {
        name: exact("onboarding.link.confirm.accept"),
      }),
    )
      .toBeVisible();
    await expect(there).toHaveURL(`${env.webUrl}${path}`);
    await there.getByRole("button", {
      name: exact("onboarding.link.confirm.accept"),
    })
      .click();
    await expect(there.getByTestId("sign-in-passkey")).toBeVisible();
    await other.close();
  });

  test("a link that was used says so", async ({ page, browser, browserName }) => {
    test.skip(browserName !== "chromium", "covered once, in Chromium");
    const to = address("link-used");
    const known = await startEmailSignIn(page, to);
    const path = await linkPath(to, known);
    await enterMailedCode(page, to, known);
    await expect(page.getByTestId("sign-in-passkey")).toBeVisible();

    const other = await browser.newContext({ ignoreHTTPSErrors: true });
    const there = await other.newPage();
    await there.goto(`${env.webUrl}${path}`);
    await expect(there.getByText(t("onboarding.link.failed"))).toBeVisible();
    await other.close();
  });
});

test.describe("passkeys", () => {
  test.skip(
    ({ browserName }) => browserName !== "chromium",
    "the virtual authenticator is Chromium only",
  );

  test("register after the code, then sign in with the passkey", async ({ browser }) => {
    const context: BrowserContext = await browser.newContext({
      ignoreHTTPSErrors: true,
    });
    const page = await context.newPage();
    const authenticator = await VirtualAuthenticator.attach(page);
    const to = address("passkey");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);

    // A6: the device makes the passkey, the page confirms and moves on.
    await expect(page.getByTestId("sign-in-passkey")).toBeVisible();
    await page.getByRole("button", {
      name: exact("onboarding.passkey.add"),
    })
      .click();
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
    expect(await authenticator.credentials()).toHaveLength(1);
    await giveName(page, "Passkey Pat");
    await skipUnlock(page);
    await expectHome(page);

    // Signed out (no cookie), the passkey alone signs in again.
    await context.clearCookies();
    await page.goto(`${env.webUrl}/welcome`);
    await page.getByRole("button", {
      name: exact("onboarding.welcome.haveAccount"),
    })
      .click();
    await page.getByRole("button", {
      name: exact("onboarding.passkey.continue"),
    })
      .click();
    // The account has its name already: straight to home.
    await expectHome(page);
    await context.close();
  });
});

test.describe("passkeys that cannot be made", () => {
  test("a ceremony the person closes is not an error", async ({ page }) => {
    // What a browser does when the sheet is dismissed.
    await page.addInitScript(() => {
      const dismissed = () =>
        Promise.reject(
          new DOMException("The operation was not allowed.", "NotAllowedError"),
        );
      // WebKit on Linux has no credentials container at all: give it one.
      if (navigator.credentials) navigator.credentials.create = dismissed;
      else {
        Object.defineProperty(navigator, "credentials", {
          value: { create: dismissed, get: dismissed },
          configurable: true,
        });
      }
    });
    const to = address("refuse");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);
    await expect(page.getByTestId("sign-in-passkey")).toBeVisible();

    await page.getByRole("button", {
      name: exact("onboarding.passkey.add"),
    })
      .click();
    await expect(page.getByText(t("onboarding.passkey.cancelled")))
      .toBeVisible();
    await expect(page).not.toHaveURL(/profile/);
    // "Not now" still carries on, with the same account.
    await page.getByRole("button", {
      name: exact("onboarding.passkey.skip"),
    })
      .click();
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
  });

  test("a device without passkeys is told, and signs in with codes", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(globalThis, "PublicKeyCredential", {
        value: undefined,
      });
    });
    // The sign-in screen offers no passkey button.
    await page.goto(`${env.webUrl}/sign-in`);
    await expect(page.getByTestId("sign-in")).toBeVisible();
    await expect(
      page.getByRole("button", { name: exact("onboarding.passkey.continue") }),
    ).toHaveCount(0);

    const to = address("nopasskey");
    const known = await startEmailSignIn(page, to);
    await enterMailedCode(page, to, known);
    await expect(page.getByText(t("onboarding.passkey.unsupportedUpgrade")))
      .toBeVisible();
    await expect(
      page.getByRole("button", { name: exact("onboarding.passkey.add") }),
    ).toHaveCount(0);
    await page.getByRole("button", {
      name: exact("onboarding.passkey.continueWithout"),
    })
      .click();
    await expect(page.getByTestId("sign-in-profile")).toBeVisible();
  });
});

type DevHooks = { askPrimer(kind: string): Promise<string> };

/** Asks for a permission the way a screen will, and returns what it answered. */
async function askPrimer(page: Page, kind: string): Promise<string> {
  // The hook appears when the app has booted.
  await page.waitForFunction(() =>
    "__jetlagDev" in (globalThis as Record<string, unknown>)
  );
  return await page.evaluate(
    (k) =>
      (globalThis as unknown as { __jetlagDev: DevHooks }).__jetlagDev
        .askPrimer(k),
    kind,
  );
}

test.describe("permission primer", () => {
  test("not asked yet: the sheet explains, Not now leaves it off", async ({ page }) => {
    await page.goto(`${env.webUrl}/welcome`);
    const answer = askPrimer(page, "locationWhileUsing");
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(t("primer.location.title")).first())
      .toBeVisible();
    await sheet.getByRole("button", { name: exact("primer.cta.notNow") })
      .click();
    expect(await answer).toBe("skipped");
    await expect(sheet).toHaveCount(0);
  });

  test("Continue shows the system prompt, and an allow closes the sheet", async ({ page, context }) => {
    await page.goto(`${env.webUrl}/welcome`);
    const answer = askPrimer(page, "locationWhileUsing");
    const sheet = page.getByRole("dialog");
    await expect(sheet).toBeVisible();
    // The person allows it in the browser's prompt.
    await context.grantPermissions(["geolocation"]);
    await context.setGeolocation({ latitude: 47.37, longitude: 8.54 });
    await sheet.getByRole("button", { name: exact("primer.cta.continue") })
      .click();
    expect(await answer).toBe("granted");
    await expect(sheet).toHaveCount(0);
  });

  test("blocked in the browser: the sheet explains and cannot ask again", async ({ page }) => {
    // What the browser reports for a camera that was blocked.
    await page.addInitScript(() => {
      const query = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = (descriptor) =>
        descriptor.name === ("camera" as PermissionName)
          ? Promise.resolve({ state: "denied" } as PermissionStatus)
          : query(descriptor);
    });
    await page.goto(`${env.webUrl}/welcome`);
    const answer = askPrimer(page, "camera");
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText(t("primer.state.denied")).first())
      .toBeVisible();
    await expect(
      sheet.getByRole("button", { name: exact("primer.cta.continue") }),
    ).toHaveCount(0);
    await sheet.getByRole("button", { name: exact("primer.cta.notNow") })
      .click();
    expect(await answer).toBe("denied");
  });

  test("already allowed: no sheet at all", async ({ page, context }) => {
    await context.grantPermissions(["geolocation"]);
    await page.goto(`${env.webUrl}/welcome`);
    expect(await askPrimer(page, "locationWhileUsing")).toBe("granted");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
