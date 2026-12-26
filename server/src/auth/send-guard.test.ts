// The abuse controls of email sends (SEC-02): proof of work on the web,
// attestation on native, and the global circuit breaker.
import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { solvePow } from "@jetlag/api";
import { DEV_AUTH, parseConfig } from "../config.ts";
import {
  type AttestationVerifier,
  devAttestationToken,
  rejectingAttestationVerifier,
} from "./attestation.ts";
import {
  type Harness,
  NATIVE_CLIENT,
  problemOf,
  sendBody,
  setup,
  WEB_CLIENT,
} from "./signin-testing.ts";
import type { SendGuardConfig } from "./send-guard.ts";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });

const guard = (patch: Partial<SendGuardConfig> = {}) => ({
  ...DEV_AUTH,
  sendGuard: { ...DEV_AUTH.sendGuard, ...patch },
});

async function challenge(h: Harness, email: string, client = WEB_CLIENT) {
  const res = await h.call("POST", "/v1/auth/email/challenge", {
    client,
    key: null,
    body: { email },
  });
  assertEquals(res.status, 200);
  return await res.json() as {
    challenge: string;
    difficulty: number;
    expiresAt: string;
  };
}

const start = (h: Harness, body: unknown, client = WEB_CLIENT, ip?: string) =>
  h.call("POST", "/v1/auth/email/start", {
    client,
    ...(ip === undefined ? {} : { ip }),
    body,
  });

async function powProof(h: Harness, email: string) {
  const c = await challenge(h, email);
  return {
    kind: "pow" as const,
    challenge: c.challenge,
    answer: solvePow(c.challenge, c.difficulty),
  };
}

async function refused(res: Response, code: string, h: Harness) {
  assertEquals(res.status, 422);
  assertEquals((await problemOf(res)).code, code);
  assertEquals(h.t.mailer.sent.length, 0, "no mail went out");
}

Deno.test("the challenge is the same shape for known and unknown addresses", async () => {
  const h = setup();
  const a = await challenge(h, "ada@example.com");
  const b = await challenge(h, "nobody@example.com");
  assertEquals(Object.keys(a).sort(), Object.keys(b).sort());
  assertEquals(a.difficulty, DEV_AUTH.sendGuard.powBits);
  assertEquals(a.expiresAt, "2026-12-23T10:02:00.000Z");
  assert(a.challenge !== b.challenge);
});

Deno.test("a web send without a proof is refused", async () => {
  const h = setup();
  const res = await start(h, { email: "ada@example.com", purpose: "signin" });
  await refused(res, "auth.proof_required", h);
});

Deno.test("a valid proof of work is accepted", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  const res = await start(h, {
    email: "ada@example.com",
    purpose: "signin",
    proof,
  });
  assertEquals(res.status, 200);
  assertEquals(h.t.mailer.sent.length, 1);
});

Deno.test("the proof binds to the normalized address", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  const res = await start(h, {
    email: "ADA@Example.com",
    purpose: "signin",
    proof,
  });
  assertEquals(res.status, 200);
});

Deno.test("a wrong proof-of-work answer is refused", async () => {
  const h = setup({ config: guard({ powBits: 20 }) });
  const c = await challenge(h, "ada@example.com");
  // 20 bits: the chance that 0 solves it is one in a million.
  const res = await start(h, {
    email: "ada@example.com",
    purpose: "signin",
    proof: { kind: "pow", challenge: c.challenge, answer: "0" },
  });
  await refused(res, "auth.proof_invalid", h);
});

Deno.test("an answer that is not a number is refused", async () => {
  const h = setup();
  const c = await challenge(h, "ada@example.com");
  for (const answer of ["", "abc", "-1", "1.5", "01"]) {
    const res = await start(h, {
      email: "ada@example.com",
      purpose: "signin",
      proof: { kind: "pow", challenge: c.challenge, answer },
    });
    assertEquals((await problemOf(res)).code, "auth.proof_invalid", answer);
  }
  assertEquals(h.t.mailer.sent.length, 0);
});

Deno.test("an expired challenge is refused", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  h.t.clock.advance(minutes(2));
  const res = await start(h, {
    email: "ada@example.com",
    purpose: "signin",
    proof,
  });
  await refused(res, "auth.proof_invalid", h);
});

Deno.test("a challenge works within its lifetime", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  h.t.clock.advance(Temporal.Duration.from({ seconds: 119 }));
  const res = await start(h, {
    email: "ada@example.com",
    purpose: "signin",
    proof,
  });
  assertEquals(res.status, 200);
});

Deno.test("a challenge for another address is refused", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  const res = await start(h, {
    email: "grace@example.com",
    purpose: "signin",
    proof,
  });
  await refused(res, "auth.proof_invalid", h);
});

Deno.test("a challenge that was changed or made up is refused", async () => {
  const h = setup();
  const c = await challenge(h, "ada@example.com");
  const [body, mac] = c.challenge.split(".") as [string, string];
  const forged = [
    `${body}.${"0".repeat(64)}`,
    `${body}x.${mac}`,
    body,
    "",
    "a.b.c",
    `${
      btoa(JSON.stringify({ n: "x", e: "2099-01-01T00:00:00.000Z", b: 0 }))
    }.${mac}`,
  ];
  for (const challenge of forged) {
    const res = await start(h, {
      email: "ada@example.com",
      purpose: "signin",
      proof: { kind: "pow", challenge, answer: "0" },
    });
    assertEquals(
      (await problemOf(res)).code,
      "auth.proof_invalid",
      challenge,
    );
  }
  assertEquals(h.t.mailer.sent.length, 0);
});

Deno.test("a proof works once: a replay is refused", async () => {
  const h = setup();
  const proof = await powProof(h, "ada@example.com");
  const body = { email: "ada@example.com", purpose: "signin", proof };
  assertEquals((await start(h, body)).status, 200);
  const again = await start(h, body);
  assertEquals(again.status, 422);
  assertEquals((await problemOf(again)).code, "auth.proof_invalid");
  assertEquals(h.t.mailer.sent.length, 1);
});

Deno.test("a send that the limits refuse does not spend its proof", async () => {
  const h = setup();
  for (let i = 0; i < 3; i++) {
    assertEquals(
      (await start(h, {
        email: "ada@example.com",
        purpose: "signin",
        proof: await powProof(h, "ada@example.com"),
      })).status,
      200,
    );
  }
  const proof = await powProof(h, "ada@example.com");
  const body = { email: "ada@example.com", purpose: "signin", proof };
  assertEquals((await start(h, body)).status, 429);
  // Fifteen minutes later the address has room, but the proof has expired.
  h.t.clock.advance(minutes(16));
  assertEquals(
    (await problemOf(await start(h, body))).code,
    "auth.proof_invalid",
  );
});

async function attestation(
  h: Harness,
  email: string,
  platform: "ios" | "android",
  client: string,
  token?: string,
) {
  const c = await challenge(h, email, client);
  return {
    email,
    purpose: "signin",
    proof: {
      kind: "attestation" as const,
      challenge: c.challenge,
      platform,
      token: token ?? devAttestationToken(platform, c.challenge),
    },
  };
}

const ANDROID = "android/2026.12.3 (bridge 3.2; locale de-CH)";

Deno.test("native clients send a proof of work like the web", async () => {
  const h = setup();
  for (const client of [NATIVE_CLIENT, ANDROID]) {
    const body = await sendBody(h, "ada@example.com", { client });
    assertEquals((await start(h, body, client)).status, 200);
  }
  assertEquals(h.t.mailer.sent.length, 2);
});

Deno.test("an attestation is accepted from the platform it names", async () => {
  const h = setup();
  const missing = await start(
    h,
    { email: "ada@example.com", purpose: "signin" },
    NATIVE_CLIENT,
  );
  await refused(missing, "auth.proof_required", h);

  const ios = await attestation(h, "ada@example.com", "ios", NATIVE_CLIENT);
  assertEquals((await start(h, ios, NATIVE_CLIENT)).status, 200);
  const android = await attestation(h, "grace@example.com", "android", ANDROID);
  assertEquals((await start(h, android, ANDROID)).status, 200);
  assertEquals(h.t.mailer.sent.length, 2);
});

Deno.test("an attestation that does not fit is refused", async () => {
  const h = setup();
  const other = await challenge(h, "ada@example.com", NATIVE_CLIENT);
  const bad = [
    // A token for another challenge, and a made-up one.
    await attestation(
      h,
      "ada@example.com",
      "ios",
      NATIVE_CLIENT,
      devAttestationToken("ios", other.challenge),
    ),
    await attestation(h, "ada@example.com", "ios", NATIVE_CLIENT, "nope"),
  ];
  for (const body of bad) {
    const res = await start(h, body, NATIVE_CLIENT);
    assertEquals((await problemOf(res)).code, "auth.proof_invalid");
  }
  // An Android attestation from an iOS client, and any from the web.
  const crossed = await attestation(
    h,
    "ada@example.com",
    "android",
    NATIVE_CLIENT,
  );
  assertEquals(
    (await problemOf(await start(h, crossed, NATIVE_CLIENT))).code,
    "auth.proof_invalid",
  );
  const web = await attestation(h, "ada@example.com", "ios", WEB_CLIENT);
  assertEquals(
    (await problemOf(await start(h, web, WEB_CLIENT))).code,
    "auth.proof_invalid",
  );
  assertEquals(h.t.mailer.sent.length, 0);
});

Deno.test("without a configured verifier an attestation is refused and a proof of work still works", async () => {
  const h = setup({ attestation: rejectingAttestationVerifier });
  const res = await start(
    h,
    await attestation(h, "ada@example.com", "ios", NATIVE_CLIENT),
    NATIVE_CLIENT,
  );
  await refused(res, "auth.proof_invalid", h);
  assertEquals(
    (await start(
      h,
      await sendBody(h, "ada@example.com"),
      NATIVE_CLIENT,
    )).status,
    200,
  );
});

Deno.test("a verifier that throws counts as a refusal", async () => {
  const broken: AttestationVerifier = {
    verify: () => Promise.reject(new Error("google is down")),
  };
  const h = setup({ attestation: broken });
  const res = await start(
    h,
    await attestation(h, "ada@example.com", "ios", NATIVE_CLIENT),
    NATIVE_CLIENT,
  );
  await refused(res, "auth.proof_invalid", h);
});

Deno.test("refused proofs are logged without the proof", async () => {
  const h = setup();
  const c = await challenge(h, "ada@example.com");
  await start(h, {
    email: "ada@example.com",
    purpose: "signin",
    proof: { kind: "pow", challenge: c.challenge, answer: "123456" },
  });
  const logs = h.t.logs.join("\n");
  assertStringIncludes(logs, "auth.proof_refused");
  assertFalse(logs.includes(c.challenge));
  assertFalse(logs.includes("ada@example.com"));
});

const BREAKER = {
  max: 3,
  window: minutes(60),
  cooldown: minutes(30),
};

async function sendTo(h: Harness, n: number) {
  const email = `user${n}@example.com`;
  return await start(
    h,
    { email, purpose: "signin", proof: await powProof(h, email) },
    WEB_CLIENT,
    `198.51.100.${n}`,
  );
}

Deno.test("the breaker stops sends past the threshold, alerts, and closes after the cooldown", async () => {
  const h = setup({ config: guard({ breaker: BREAKER }) });
  for (let i = 0; i < 3; i++) assertEquals((await sendTo(h, i)).status, 200);
  assertEquals(h.t.mailer.sent.length, 3);
  assertFalse(h.t.logs.join("\n").includes("auth.send_breaker_open"));

  const tripped = await sendTo(h, 3);
  assertEquals(tripped.status, 503);
  const problem = await problemOf(tripped);
  assertEquals(problem.code, "auth.sends_paused");
  assertEquals(problem.params, { retryAfter: 1800 });
  assertEquals(h.t.mailer.sent.length, 3, "the refused send mailed nothing");

  // One alert, at error level, with the numbers and no address.
  const alerts = h.t.logs.filter((l) => l.includes("auth.send_breaker_open"));
  assertEquals(alerts.length, 1);
  const alert = JSON.parse(alerts[0]!);
  assertEquals(alert.level, "error");
  assertEquals(alert.count, 3);
  assertEquals(alert.max, 3);
  assertFalse(alerts[0]!.includes("@"));
  const audit = h.t.storage.main.prepare(
    "SELECT kind FROM security_audit WHERE kind = 'email.breaker_tripped'",
  ).all();
  assertEquals(audit.length, 1);

  // Open: every send is refused, from any address, and nothing more alerts.
  h.t.clock.advance(minutes(10));
  const still = await problemOf(await sendTo(h, 4));
  assertEquals(still.code, "auth.sends_paused");
  assertEquals(still.params, { retryAfter: 1200 });
  assertEquals(
    h.t.logs.filter((l) => l.includes("auth.send_breaker_open")).length,
    1,
  );

  // Closed again after the cooldown, and the count starts over.
  h.t.clock.advance(minutes(21));
  for (let i = 5; i < 8; i++) assertEquals((await sendTo(h, i)).status, 200);
  assertEquals(h.t.mailer.sent.length, 6);
  assertEquals((await sendTo(h, 8)).status, 503);
  assertEquals(
    h.t.logs.filter((l) => l.includes("auth.send_breaker_open")).length,
    2,
  );
});

Deno.test("the breaker counts mails that went out, not refused attempts", async () => {
  const h = setup({ config: guard({ breaker: BREAKER }) });
  for (let i = 0; i < 5; i++) {
    await start(h, { email: "a@example.com", purpose: "signin" });
    await start(h, {
      email: "a@example.com",
      purpose: "signin",
      proof: { kind: "pow", challenge: "x", answer: "0" },
    });
  }
  for (let i = 0; i < 3; i++) assertEquals((await sendTo(h, i)).status, 200);
});

Deno.test("sends in the window age out of the count", async () => {
  const h = setup({ config: guard({ breaker: BREAKER }) });
  assertEquals((await sendTo(h, 0)).status, 200);
  assertEquals((await sendTo(h, 1)).status, 200);
  h.t.clock.advance(minutes(61));
  // The two old sends no longer count: three more fit.
  for (let i = 2; i < 5; i++) assertEquals((await sendTo(h, i)).status, 200);
});

Deno.test("the breaker stays open across a restart", async () => {
  const h = setup({ config: guard({ breaker: BREAKER }) });
  for (let i = 0; i < 3; i++) await sendTo(h, i);
  assertEquals((await sendTo(h, 3)).status, 503);
  // A second harness on the same database: a new process.
  const { createApp } = await import("../server.ts");
  const { createAuth } = await import("./mod.ts");
  const { DevAttestationVerifier } = await import("./attestation.ts");
  const auth = createAuth({
    db: h.t.storage.main,
    clock: h.t.clock,
    logger: h.t.logger,
    signIn: {
      mailer: h.t.mailer,
      config: guard({ breaker: BREAKER }),
      attestation: new DevAttestationVerifier(),
      policyLimits: "off",
    },
  });
  const app = createApp({
    logger: h.t.logger,
    auth,
    api: { clock: h.t.clock, trustedProxyHops: 1 },
  });
  const email = "late@example.com";
  const c = await (await app.handler(
    new Request("http://localhost/v1/auth/email/challenge", {
      method: "POST",
      headers: { "content-type": "application/json", "x-client": WEB_CLIENT },
      body: JSON.stringify({ email }),
    }),
  )).json();
  const res = await app.handler(
    new Request("http://localhost/v1/auth/email/start", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-client": WEB_CLIENT,
        "idempotency-key": "01924f4e-0000-7000-8000-0000000000aa",
      },
      body: JSON.stringify({
        email,
        purpose: "signin",
        proof: {
          kind: "pow",
          challenge: c.challenge,
          answer: solvePow(c.challenge, c.difficulty),
        },
      }),
    }),
  );
  assertEquals((await problemOf(res)).code, "auth.sends_paused");
});

Deno.test("the send guard's settings come from the environment", () => {
  const local = parseConfig({ APP_ENV: "test" });
  assertEquals(local.auth!.sendGuard.powBits, DEV_AUTH.sendGuard.powBits);

  const tuned = parseConfig({
    APP_ENV: "test",
    EMAIL_POW_BITS: "20",
    EMAIL_POW_TTL_SECONDS: "90",
    EMAIL_BREAKER_MAX: "50",
    EMAIL_BREAKER_WINDOW_MINUTES: "30",
    EMAIL_BREAKER_COOLDOWN_MINUTES: "15",
  });
  assertEquals(tuned.auth!.sendGuard, {
    powBits: 20,
    challengeTtl: Temporal.Duration.from({ seconds: 90 }),
    breaker: { max: 50, window: minutes(30), cooldown: minutes(15) },
  });

  for (
    const bad of [
      { EMAIL_POW_BITS: "29" },
      { EMAIL_POW_BITS: "x" },
      { EMAIL_BREAKER_MAX: "0" },
      { EMAIL_BREAKER_WINDOW_MINUTES: "1441" },
    ]
  ) {
    let thrown = false;
    try {
      parseConfig({ APP_ENV: "test", ...bad });
    } catch {
      thrown = true;
    }
    assert(thrown, JSON.stringify(bad));
  }

  const credentials = parseConfig({
    APP_ENV: "test",
    APP_ATTEST_APP_ID: "TEAM.dev.lcas.jetlagapp",
    PLAY_INTEGRITY_PACKAGE: "dev.lcas.jetlagapp",
  });
  assertEquals(credentials.attestation, {
    appleAppId: "TEAM.dev.lcas.jetlagapp",
    googlePackage: "dev.lcas.jetlagapp",
  });
  assertEquals(local.attestation, undefined);
});
