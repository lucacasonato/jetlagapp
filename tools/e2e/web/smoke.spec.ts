// Web smoke flow against the local stack (05 §11.4, §17.6). `pnpm e2e:web`
// starts the stack with `CLOCK=sim`, runs this, and keeps logs, the mail
// dump, the data directory and recordings if it fails.
import { expect, test } from "@playwright/test";
import { SimClockClient } from "../src/clock.ts";
import { e2eEnv } from "../src/env.ts";
import { MailpitClient } from "../src/mailpit.ts";
import { ProbeClient } from "../src/probe.ts";
import { VirtualAuthenticator } from "../src/webauthn.ts";
import { FixtureServer, WEBAUTHN_HTML } from "./fixtures.ts";

const env = e2eEnv();
const clock = new SimClockClient(env.apiUrl);
const mail = new MailpitClient(env.mailpitUrl);
const probes = new ProbeClient(env.apiUrl);
const fixtures = new FixtureServer();

test.beforeAll(() => fixtures.start());
test.afterAll(() => fixtures.stop());

test.describe("api", () => {
  test("health and readiness", async ({ request }) => {
    const health = await request.get(`${env.apiUrl}/healthz`);
    expect(health.status()).toBe(200);
    const ready = await request.get(`${env.apiUrl}/readyz`);
    expect(ready.status()).toBe(200);
    expect(await ready.json()).toMatchObject({ status: "ready" });
  });

  test("status reports the sim clock, which only the harness moves", async ({ request }) => {
    const before = await clock.now();
    expect(before.driver).toBe("sim");

    const status = await request.get(`${env.apiUrl}/v1/server/status`);
    expect(status.status()).toBe(200);
    const first = (await status.json()) as { serverTime: string };
    // The clock stands still between two reads.
    expect(first.serverTime).toBe((await clock.now()).now);

    const after = await clock.advance("PT30M");
    const second = (await (await request.get(`${env.apiUrl}/v1/server/status`))
      .json()) as { serverTime: string };
    expect(second.serverTime).toBe(after.now);
    expect(Date.parse(after.now) - Date.parse(before.now)).toBe(30 * 60_000);
  });

  test("calendar units are refused by the sim clock", async ({ request }) => {
    const response = await request.post(`${env.apiUrl}/internal/dev/clock`, {
      data: { advance: "P1D" },
    });
    expect(response.status()).toBe(400);
  });
});

test.describe("mail", () => {
  test("reads the latest code sent to an address", async () => {
    const address = `${crypto.randomUUID()}@jetlag.test`;
    await mail.inject({
      to: address,
      subject: "Your code",
      text: "Your sign-in code is 123456. It expires in ten minutes.",
    });
    const { code, mail: message } = await mail.waitForCode(address);
    expect(code).toBe("123456");
    expect(message.subject).toBe("Your code");

    // A second code is told apart from the first by the ids seen before it.
    const seen = await mail.knownIds(address);
    await mail.inject({ to: address, subject: "Again", text: "Code: 654321" });
    const next = await mail.waitForCode(address, { ignore: seen });
    expect(next.code).toBe("654321");
  });
});

test.describe("web app", () => {
  test("the app starts, reaches the api and reports it", async ({ page }) => {
    await probes.clear();
    await page.goto(env.webUrl);
    // Nobody is signed in: the home screen sends the visitor to Welcome.
    await expect(page).toHaveURL(`${env.webUrl}/welcome`);
    await expect(page.getByTestId("welcome")).toBeVisible();
    // The api saw the page's own report too, which is how the shells are read.
    const probe = await probes.waitFor("web", "api reachable");
    expect(probe.seq).toBeGreaterThan(0);
  });
});

test.describe("passkeys", () => {
  test("a virtual authenticator registers and signs in", async ({ page, browserName }) => {
    test.skip(
      browserName !== "chromium",
      "CDP virtual authenticators are Chromium only",
    );
    const url = fixtures.add("/webauthn", WEBAUTHN_HTML);
    await page.goto(url);
    const authenticator = await VirtualAuthenticator.attach(page);
    try {
      const registered = await page.evaluate(() =>
        (globalThis as unknown as { register(): Promise<string> }).register()
      );
      const [credential] = await authenticator.credentials();
      expect(await authenticator.credentials()).toHaveLength(1);
      expect(credential?.rpId).toBe("localhost");
      expect(credential?.isResidentCredential).toBe(true);

      const countBefore = credential?.signCount ?? 0;
      const signedIn = await page.evaluate(() =>
        (globalThis as unknown as { authenticate(): Promise<string> })
          .authenticate()
      );
      expect(signedIn).toBe(registered);
      expect((await authenticator.credentials())[0]?.signCount).toBeGreaterThan(
        countBefore,
      );

      await authenticator.setUserVerified(false);
      await expect(
        page.evaluate(() =>
          (globalThis as unknown as { authenticate(): Promise<string> })
            .authenticate()
        ),
      ).rejects.toThrow(/NotAllowedError|not allowed/i);
    } finally {
      await authenticator.dispose();
    }
  });
});

// TODO(AUTH-02): the full sign-in and game smoke. Steps 1 to 4 (sign-up with a
// code, passkey, sign-in again) run in `sign-in.spec.ts`; the rest needs rooms
// and games. Steps, with the harness pieces each one uses:
//   1. `page.goto(<web app url>)` in a fresh context. Attach a
//      `VirtualAuthenticator` to the page.
//   2. Enter `${crypto.randomUUID()}@jetlag.test` on the sign-in screen. Take
//      `mail.knownIds(address)` first, then press "Send code".
//   3. `mail.waitForCode(address, { ignore })` and type the code. Expect the
//      "add a passkey" prompt, accept it, and expect
//      `authenticator.credentials()` to hold one credential.
//   4. Reload, sign out, sign in with the passkey. Expect the home screen.
//   5. Create a room, copy the invite link, and open it in two more contexts
//      (two seekers, each with a second address and its own code).
//   6. Start a game with the small fixture map. `clock.advance("PT30M")` ends
//      the hiding period. Expect every context to show the seeking phase.
//   7. `clock.advance` past a question deadline and expect the overdue state.
//   8. Restart the api (needs a restart helper on the stack handle in
//      tools/e2e/src/run/stack.ts) and expect every context to resume
//      without losing an intent.
test.fixme("sign in, create a room and play a round", () => {});
