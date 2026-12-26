// Email sign-in against a real SMTP sink: the SmtpMailer sends to Mailpit,
// the test reads the message back from Mailpit's API and signs in with what it
// finds. Skipped when Mailpit is not running (`deno task dev:stack` starts it).
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { DEV_AUTH } from "../config.ts";
import { openStorage } from "../db/open.ts";
import { SmtpMailer } from "../drivers/mailer.ts";
import { Logger } from "../log.ts";
import { createApp } from "../server.ts";
import { createAuth } from "./mod.ts";
import { devAttestationToken, DevAttestationVerifier } from "./attestation.ts";
import {
  clearMailpit,
  MAILPIT_SMTP,
  mailpitAvailable,
  waitForMail,
} from "./mailpit-testing.ts";
import { START } from "./testing.ts";
import { newKey } from "./signin-testing.ts";

const available = await mailpitAvailable();
if (!available) {
  console.warn("Mailpit is not running: skipping the Mailpit sign-in tests");
}

function stack() {
  const storage = openStorage(":memory:");
  const clock = new FakeClock(START);
  const logger = new Logger({ clock, sink: () => {} });
  const auth = createAuth({
    db: storage.main,
    clock,
    logger,
    signIn: {
      mailer: new SmtpMailer({ ...MAILPIT_SMTP, now: () => clock.now() }),
      config: DEV_AUTH,
      attestation: new DevAttestationVerifier(),
      policyLimits: "off",
    },
  });
  const app = createApp({ logger, auth, api: { clock } });
  const call = (method: string, path: string, body?: unknown, token?: string) =>
    app.handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          "idempotency-key": newKey(),
          "x-client": "ios/2026.12.3",
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  // The app's own client sends an attestation: the dev verifier takes it.
  const send = async (email: string) => {
    const { challenge } = await (await call(
      "POST",
      "/v1/auth/email/challenge",
      { email },
    )).json();
    return call("POST", "/v1/auth/email/start", {
      email,
      purpose: "signin",
      proof: {
        kind: "attestation",
        challenge,
        platform: "ios",
        token: await devAttestationToken("ios", challenge),
      },
    });
  };
  return { call, send };
}

Deno.test({
  name: "Mailpit: the emailed code signs a new user in",
  ignore: !available,
  async fn() {
    await clearMailpit();
    const { call, send } = stack();
    const email = "ada.mailpit@example.com";
    const started = await send(email);
    assertEquals(started.status, 200);
    const { challengeId } = await started.json();

    const mail = await waitForMail(email);
    const code = /^(\d{6})$/m.exec(mail.text)?.[1];
    assert(code !== undefined, "the text part holds the code");
    assertEquals(mail.subject, `${code} is your Jet Lag code`);
    assertStringIncludes(mail.html, code);
    assertStringIncludes(mail.html, 'lang="en"');

    const verified = await call("POST", "/v1/auth/email/verify", {
      challengeId,
      code,
    });
    assertEquals(verified.status, 200);
    const session = await verified.json();
    assertEquals(session.isNewUser, true);
    const me =
      await (await call("GET", "/v1/me", undefined, session.accessToken))
        .json();
    assertEquals(me.email, email);
  },
});

Deno.test({
  name: "Mailpit: the magic link in the email signs in once",
  ignore: !available,
  async fn() {
    await clearMailpit();
    const { call, send } = stack();
    const email = "grace.mailpit@example.com";
    await (await send(email)).body?.cancel();

    const mail = await waitForMail(email);
    const link = /https:\/\/localhost:5173\/auth\/link\/(vch_[\w-]+\.[\w-]+)/
      .exec(mail.html);
    assert(link !== null, "the HTML part holds the link");
    const token = link[1]!;
    // The text part holds the same link.
    assertStringIncludes(mail.text, token);

    const looked = await call("GET", `/v1/auth/email/link/${token}`);
    assertEquals(looked.status, 200);
    const { challengeId } = await looked.json();
    const verified = await call("POST", "/v1/auth/email/verify", {
      challengeId,
      linkToken: token,
    });
    assertEquals(verified.status, 200);
    const again = await call("POST", "/v1/auth/email/verify", {
      challengeId,
      linkToken: token,
    });
    assertEquals(again.status, 422);
  },
});
