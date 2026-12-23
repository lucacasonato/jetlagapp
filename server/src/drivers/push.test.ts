// Push drivers against fakes: APNs (fake transport and a local HTTP/2
// server), FCM and Web Push (fake fetch), the local driver (fake command
// runner) and the router.
import node_http2 from "node:http2";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import {
  ApnsPushProvider,
  type ApnsRequest,
  type ApnsResponse,
  type ApnsTransport,
  buildApnsPayload,
  Http2ApnsTransport,
} from "./push-apns.ts";
import {
  base64urlDecode,
  base64urlEncode,
  pemToDer,
  unixSeconds,
} from "./push-crypto.ts";
import { buildFcmData, FcmPushProvider } from "./push-fcm.ts";
import {
  type CommandRunner,
  DEV_PUSH_ACTION,
  LocalPushProvider,
} from "./push-local.ts";
import { RoutingPushProvider } from "./push-router.ts";
import { buildWebPayload, WebPushProvider } from "./push-web.ts";
import type { PushMessage, PushTarget } from "./push.ts";

const NOW = Temporal.Instant.from("2026-12-23T10:00:00Z");
const clock = () => new FakeClock(NOW);
const text = new TextDecoder();
const encoder = new TextEncoder();

const message: PushMessage = {
  title: "Seeking has started",
  body: "Ask your first question.",
  urgency: "high",
  collapseId: "gam_1:run.phase",
  threadId: "gam_1",
  channel: "game",
  ttl: Temporal.Duration.from({ minutes: 10 }),
  data: { route: "/games/gam_1", gameId: "gam_1" },
};

const toPem = (label: string, der: ArrayBuffer) => {
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der)));
  return `-----BEGIN ${label}-----\n${
    b64.match(/.{1,64}/g)!.join("\n")
  }\n-----END ${label}-----\n`;
};

async function ecKeyPair() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pem = toPem(
    "PRIVATE KEY",
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  return { pem, publicKey: pair.publicKey };
}

/** Verifies an ES256 JWT and returns its claims. */
async function verifyEs256(jwt: string, publicKey: CryptoKey) {
  const [header, claims, signature] = jwt.split(".") as [
    string,
    string,
    string,
  ];
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    base64urlDecode(signature) as BufferSource,
    encoder.encode(`${header}.${claims}`),
  );
  assert(ok, "bad signature");
  return {
    header: JSON.parse(text.decode(base64urlDecode(header))),
    claims: JSON.parse(text.decode(base64urlDecode(claims))),
  };
}

// -- APNs ---------------------------------------------------------------------

class FakeApns implements ApnsTransport {
  readonly requests: ApnsRequest[] = [];
  responses: ApnsResponse[] = [{ status: 200, body: "" }];
  closed = false;
  request(request: ApnsRequest): Promise<ApnsResponse> {
    this.requests.push(request);
    const next = this.responses.length > 1
      ? this.responses.shift()!
      : this.responses[0]!;
    return Promise.resolve(next);
  }
  close() {
    this.closed = true;
  }
}

const ios: PushTarget = {
  platform: "ios",
  token: "abc123",
  bundleId: "app.jetlag",
  environment: "sandbox",
};

Deno.test("APNs sends the alert with the headers 05 §7.1 names", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  const clk = clock();
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "KEY1", teamId: "TEAM1" },
    now: () => clk.now(),
    defaultEnvironment: "production",
    transport,
  });

  assertEquals(await apns.send(ios, message), { status: "delivered" });
  const [request] = transport.requests;
  assertEquals(request!.host, "api.sandbox.push.apple.com");
  assertEquals(request!.path, "/3/device/abc123");
  const h = request!.headers;
  assertEquals(h["apns-topic"], "app.jetlag");
  assertEquals(h["apns-push-type"], "alert");
  assertEquals(h["apns-priority"], "10");
  assertEquals(h["apns-collapse-id"], "gam_1:run.phase");
  assertEquals(h["apns-expiration"], String(unixSeconds(NOW) + 600));

  const payload = JSON.parse(request!.body);
  assertEquals(payload.aps.alert, {
    title: "Seeking has started",
    body: "Ask your first question.",
  });
  assertEquals(payload.aps["interruption-level"], "time-sensitive");
  assertEquals(payload.aps["thread-id"], "gam_1");
  assertEquals(payload.route, "/games/gam_1");

  const jwt = h.authorization!.replace(/^bearer /, "");
  const { header, claims } = await verifyEs256(jwt, keys.publicKey);
  assertEquals(header, { alg: "ES256", typ: "JWT", kid: "KEY1" });
  assertEquals(claims, { iss: "TEAM1", iat: unixSeconds(NOW) });
});

Deno.test("APNs uses the production host by default and active for normal urgency", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "K", teamId: "T" },
    now: () => NOW,
    defaultEnvironment: "production",
    transport,
  });
  await apns.send(
    { platform: "ios", token: "t", bundleId: "app.jetlag" },
    { ...message, urgency: "normal" },
  );
  assertEquals(transport.requests[0]!.host, "api.push.apple.com");
  assertEquals(transport.requests[0]!.headers["apns-priority"], "5");
  assertEquals(
    buildApnsPayload({ ...message, urgency: "normal" }).aps,
    {
      alert: { title: message.title, body: message.body },
      sound: "default",
      "interruption-level": "active",
      "relevance-score": 0.5,
      "thread-id": "gam_1",
    },
  );
});

Deno.test("APNs reuses the provider token and refreshes it before an hour", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  const clk = clock();
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "K", teamId: "T" },
    now: () => clk.now(),
    defaultEnvironment: "sandbox",
    transport,
  });
  await apns.send(ios, message);
  clk.advance(Temporal.Duration.from({ minutes: 30 }));
  await apns.send(ios, message);
  clk.advance(Temporal.Duration.from({ minutes: 20 }));
  await apns.send(ios, message);
  const tokens = transport.requests.map((r) => r.headers.authorization);
  assertEquals(tokens[0], tokens[1]);
  assertNotEquals(tokens[1], tokens[2]);
});

Deno.test("APNs maps responses to results", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "K", teamId: "T" },
    now: () => NOW,
    defaultEnvironment: "sandbox",
    transport,
  });
  const result = async (response: ApnsResponse) => {
    transport.responses = [response];
    return await apns.send(ios, message);
  };
  assertEquals(
    await result({ status: 410, body: '{"reason":"Unregistered"}' }),
    { status: "unregistered" },
  );
  assertEquals(
    await result({ status: 429, body: '{"reason":"TooManyRequests"}' }),
    { status: "failed", retryable: true },
  );
  assertEquals(
    await result({ status: 503, body: "" }),
    { status: "failed", retryable: true },
  );
  assertEquals(
    await result({ status: 400, body: '{"reason":"BadDeviceToken"}' }),
    { status: "failed", retryable: false },
  );
  // No topic: nothing to send.
  assertEquals(
    await apns.send({ platform: "ios", token: "t" }, message),
    { status: "failed", retryable: false },
  );
});

Deno.test("APNs retries once with a new token after ExpiredProviderToken", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  transport.responses = [
    { status: 403, body: '{"reason":"ExpiredProviderToken"}' },
    { status: 200, body: "" },
  ];
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "K", teamId: "T" },
    now: () => NOW,
    defaultEnvironment: "sandbox",
    transport,
  });
  assertEquals(await apns.send(ios, message), { status: "delivered" });
  assertEquals(transport.requests.length, 2);
});

Deno.test("APNs hashes a collapse id that is over 64 bytes", async () => {
  const keys = await ecKeyPair();
  const transport = new FakeApns();
  const apns = new ApnsPushProvider({
    config: { keyPem: keys.pem, keyId: "K", teamId: "T" },
    now: () => NOW,
    defaultEnvironment: "sandbox",
    transport,
  });
  await apns.send(ios, { ...message, collapseId: "x".repeat(100) });
  const id = transport.requests[0]!.headers["apns-collapse-id"]!;
  assert(id.length <= 64);
  assertNotEquals(id, "x".repeat(100));
});

Deno.test("APNs transport speaks HTTP/2 to a server", async () => {
  const seen: { headers: node_http2.IncomingHttpHeaders; body: string }[] = [];
  const server = node_http2.createServer();
  server.on("stream", (stream: node_http2.ServerHttp2Stream, headers) => {
    let body = "";
    stream.on("data", (chunk) => body += chunk);
    stream.on("end", () => {
      seen.push({ headers, body });
      stream.respond({ ":status": 410 });
      stream.end('{"reason":"Unregistered"}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const transport = new Http2ApnsTransport({
    origin: () => `http://127.0.0.1:${port}`,
  });
  try {
    const response = await transport.request({
      host: "api.sandbox.push.apple.com",
      path: "/3/device/tok",
      headers: { "apns-topic": "app.jetlag" },
      body: "{}",
    });
    assertEquals(response, { status: 410, body: '{"reason":"Unregistered"}' });
    // The second request reuses the session.
    await transport.request({
      host: "api.sandbox.push.apple.com",
      path: "/3/device/tok2",
      headers: {},
      body: "{}",
    });
    assertEquals(seen.length, 2);
    assertEquals(seen[0]!.headers[":path"], "/3/device/tok");
    assertEquals(seen[0]!.headers["apns-topic"], "app.jetlag");
    assertEquals(seen[0]!.body, "{}");
  } finally {
    transport.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

// -- FCM ----------------------------------------------------------------------

async function rsaPem() {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  return {
    pem: toPem(
      "PRIVATE KEY",
      await crypto.subtle.exportKey("pkcs8", pair.privateKey),
    ),
    publicKey: pair.publicKey,
  };
}

interface FcmCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function fakeFcm(sendResponses: { status: number; body: string }[]) {
  const calls: FcmCall[] = [];
  let tokens = 0;
  const fetch = (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ) => {
    calls.push({ url, headers: init.headers, body: init.body });
    if (url === "https://oauth2.example/token") {
      tokens++;
      return Promise.resolve({
        status: 200,
        text: () =>
          Promise.resolve(
            JSON.stringify({ access_token: `at-${tokens}`, expires_in: 3600 }),
          ),
      });
    }
    const next = sendResponses.length > 1
      ? sendResponses.shift()!
      : sendResponses[0]!;
    return Promise.resolve({
      status: next.status,
      text: () => Promise.resolve(next.body),
    });
  };
  return { calls, fetch };
}

const android: PushTarget = {
  platform: "android",
  token: "fcm-token-1",
  bundleId: "app.jetlag",
};

Deno.test("FCM sends a data message with priority, collapse key and ttl", async () => {
  const key = await rsaPem();
  const fake = fakeFcm([{ status: 200, body: "{}" }]);
  const clk = clock();
  const fcm = new FcmPushProvider({
    config: {
      projectId: "jetlag-test",
      clientEmail: "svc@jetlag-test.iam.example",
      privateKeyPem: key.pem,
      tokenUri: "https://oauth2.example/token",
    },
    now: () => clk.now(),
    fetch: fake.fetch,
  });
  assertEquals(await fcm.send(android, message), { status: "delivered" });

  const [auth, send] = fake.calls as [FcmCall, FcmCall];
  const form = new URLSearchParams(auth.body);
  assertEquals(
    form.get("grant_type"),
    "urn:ietf:params:oauth:grant-type:jwt-bearer",
  );
  const [header, claims, signature] = form.get("assertion")!.split(".") as [
    string,
    string,
    string,
  ];
  assert(
    await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key.publicKey,
      base64urlDecode(signature) as BufferSource,
      encoder.encode(`${header}.${claims}`),
    ),
  );
  assertEquals(JSON.parse(text.decode(base64urlDecode(claims))), {
    iss: "svc@jetlag-test.iam.example",
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.example/token",
    iat: unixSeconds(NOW),
    exp: unixSeconds(NOW) + 3600,
  });

  assertEquals(
    send.url,
    "https://fcm.googleapis.com/v1/projects/jetlag-test/messages:send",
  );
  assertEquals(send.headers.authorization, "Bearer at-1");
  assertEquals(JSON.parse(send.body), {
    message: {
      token: "fcm-token-1",
      data: {
        route: "/games/gam_1",
        gameId: "gam_1",
        title: "Seeking has started",
        body: "Ask your first question.",
        channel: "game",
        threadId: "gam_1",
      },
      android: {
        priority: "HIGH",
        collapse_key: "gam_1:run.phase",
        ttl: "600s",
      },
    },
  });
  assertEquals(buildFcmData(message).title, "Seeking has started");
});

Deno.test("FCM caches the access token and refreshes it when it is about to expire", async () => {
  const key = await rsaPem();
  const fake = fakeFcm([{ status: 200, body: "{}" }]);
  const clk = clock();
  const fcm = new FcmPushProvider({
    config: {
      projectId: "p",
      clientEmail: "e",
      privateKeyPem: key.pem,
      tokenUri: "https://oauth2.example/token",
    },
    now: () => clk.now(),
    fetch: fake.fetch,
  });
  await fcm.send(android, message);
  await fcm.send(android, message);
  clk.advance(Temporal.Duration.from({ minutes: 56 }));
  await fcm.send(android, message);
  const auths = fake.calls.filter((c) => c.url.includes("oauth2")).length;
  assertEquals(auths, 2);
  assertEquals(fake.calls.at(-1)!.headers.authorization, "Bearer at-2");
});

Deno.test("FCM maps errors: UNREGISTERED, 401 once, quota and server errors", async () => {
  const key = await rsaPem();
  const config = {
    projectId: "p",
    clientEmail: "e",
    privateKeyPem: key.pem,
    tokenUri: "https://oauth2.example/token",
  };
  const run = async (responses: { status: number; body: string }[]) => {
    const fake = fakeFcm(responses);
    const fcm = new FcmPushProvider({
      config,
      now: () => NOW,
      fetch: fake.fetch,
    });
    return { result: await fcm.send(android, message), fake };
  };
  assertEquals(
    (await run([{
      status: 404,
      body: JSON.stringify({
        error: {
          status: "NOT_FOUND",
          details: [{ errorCode: "UNREGISTERED" }],
        },
      }),
    }])).result,
    { status: "unregistered" },
  );
  assertEquals(
    (await run([{ status: 429, body: "{}" }])).result,
    { status: "failed", retryable: true },
  );
  assertEquals(
    (await run([{ status: 503, body: "{}" }])).result,
    { status: "failed", retryable: true },
  );
  assertEquals(
    (await run([{ status: 400, body: "{}" }])).result,
    { status: "failed", retryable: false },
  );
  const retried = await run([
    { status: 401, body: "{}" },
    { status: 200, body: "{}" },
  ]);
  assertEquals(retried.result, { status: "delivered" });
  assertEquals(
    retried.fake.calls.filter((c) => c.url.includes("oauth2")).length,
    2,
  );
});

// -- Web Push -----------------------------------------------------------------

/** The browser side of RFC 8291: a subscription and its decryption. */
async function subscription() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const publicRaw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    keys: { p256dh: base64urlEncode(publicRaw), auth: base64urlEncode(auth) },
    async decrypt(body: Uint8Array): Promise<string> {
      const salt = body.slice(0, 16);
      assertEquals(
        new DataView(body.buffer, body.byteOffset).getUint32(16),
        4096,
      );
      const idLength = body[20]!;
      const asPublic = body.slice(21, 21 + idLength);
      const record = body.slice(21 + idLength);
      const senderKey = await crypto.subtle.importKey(
        "raw",
        asPublic as BufferSource,
        { name: "ECDH", namedCurve: "P-256" },
        false,
        [],
      );
      const shared = await crypto.subtle.deriveBits(
        { name: "ECDH", public: senderKey },
        pair.privateKey,
        256,
      );
      const hkdf = async (
        secret: BufferSource,
        saltBytes: Uint8Array,
        info: Uint8Array,
        bytes: number,
      ) =>
        new Uint8Array(
          await crypto.subtle.deriveBits(
            {
              name: "HKDF",
              hash: "SHA-256",
              salt: saltBytes as BufferSource,
              info: info as BufferSource,
            },
            await crypto.subtle.importKey("raw", secret, "HKDF", false, [
              "deriveBits",
            ]),
            bytes * 8,
          ),
        );
      const concat = (...parts: Uint8Array[]) =>
        Uint8Array.from(parts.flatMap((p) => [...p]));
      const ikm = await hkdf(
        shared,
        auth,
        concat(encoder.encode("WebPush: info\0"), publicRaw, asPublic),
        32,
      );
      const cek = await hkdf(
        ikm as BufferSource,
        salt,
        encoder.encode("Content-Encoding: aes128gcm\0"),
        16,
      );
      const nonce = await hkdf(
        ikm as BufferSource,
        salt,
        encoder.encode("Content-Encoding: nonce\0"),
        12,
      );
      const plain = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: nonce as BufferSource },
          await crypto.subtle.importKey(
            "raw",
            cek as BufferSource,
            "AES-GCM",
            false,
            ["decrypt"],
          ),
          record as BufferSource,
        ),
      );
      assertEquals(plain.at(-1), 2);
      return text.decode(plain.slice(0, -1));
    },
  };
}

async function vapid() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  return {
    config: {
      publicKey: base64urlEncode(raw),
      privateKey: jwk.d!,
      subject: "mailto:ops@jetlag.example",
    },
    publicKey: pair.publicKey,
  };
}

Deno.test("Web Push encrypts the payload for the subscription and signs VAPID", async () => {
  const sub = await subscription();
  const keys = await vapid();
  let request: {
    url: string;
    headers: Record<string, string>;
    body: Uint8Array;
  } | undefined;
  const web = new WebPushProvider({
    config: keys.config,
    now: () => NOW,
    fetch: (url, init) => {
      request = { url, ...init };
      return Promise.resolve({ status: 201 });
    },
  });
  const target: PushTarget = {
    platform: "web",
    token: "https://push.example/send/abc",
    webPush: sub.keys,
  };
  assertEquals(await web.send(target, message), { status: "delivered" });

  const sent = request!;
  assertEquals(sent.url, "https://push.example/send/abc");
  assertEquals(sent.headers["content-encoding"], "aes128gcm");
  assertEquals(sent.headers.ttl, "600");
  assertEquals(sent.headers.urgency, "high");
  assertEquals(sent.headers.topic!.length <= 32, true);
  assert(/^[A-Za-z0-9_-]+$/.test(sent.headers.topic!));
  assertEquals(
    JSON.parse(await sub.decrypt(sent.body)),
    buildWebPayload(message),
  );
  assertEquals(buildWebPayload(message), {
    title: "Seeking has started",
    body: "Ask your first question.",
    tag: "gam_1:run.phase",
    requireInteraction: true,
    data: { route: "/games/gam_1", gameId: "gam_1" },
  });

  const match = /^vapid t=(\S+), k=(\S+)$/.exec(sent.headers.authorization!)!;
  assertEquals(match[2], keys.config.publicKey);
  const { claims } = await verifyEs256(match[1]!, keys.publicKey);
  assertEquals(claims, {
    aud: "https://push.example",
    exp: unixSeconds(NOW) + 12 * 3600,
    sub: "mailto:ops@jetlag.example",
  });
});

Deno.test("Web Push maps responses and refuses bad subscriptions", async () => {
  const sub = await subscription();
  const keys = await vapid();
  let status = 201;
  const web = new WebPushProvider({
    config: keys.config,
    now: () => NOW,
    fetch: () => Promise.resolve({ status }),
  });
  const target: PushTarget = {
    platform: "web",
    token: "https://push.example/send/abc",
    webPush: sub.keys,
  };
  for (
    const [code, expected] of [
      [404, { status: "unregistered" }],
      [410, { status: "unregistered" }],
      [429, { status: "failed", retryable: true }],
      [500, { status: "failed", retryable: true }],
      [413, { status: "failed", retryable: false }],
      [403, { status: "failed", retryable: false }],
    ] as const
  ) {
    status = code;
    assertEquals(await web.send(target, message), expected);
  }
  // No keys, a plain-http endpoint, and a payload over the record size.
  assertEquals(
    await web.send({ ...target, webPush: undefined }, message),
    { status: "failed", retryable: false },
  );
  assertEquals(
    await web.send({ ...target, token: "http://push.example/x" }, message),
    { status: "failed", retryable: false },
  );
  assertEquals(
    await web.send(target, { ...message, body: "x".repeat(5000) }),
    { status: "failed", retryable: false },
  );
});

// -- Local --------------------------------------------------------------------

function recorder() {
  const calls: { command: string; args: readonly string[]; stdin?: string }[] =
    [];
  let code = 0;
  const run: CommandRunner = (command, args, stdin) => {
    calls.push({ command, args, ...(stdin === undefined ? {} : { stdin }) });
    return Promise.resolve({ code });
  };
  return {
    calls,
    run,
    fail() {
      code = 1;
    },
  };
}

Deno.test("local driver sends the APNs payload to the booted simulator", async () => {
  const rec = recorder();
  const local = new LocalPushProvider({ now: () => NOW, run: rec.run });
  assertEquals(
    await local.send(
      { platform: "ios", token: "real-apns-token", bundleId: "app.jetlag" },
      message,
    ),
    { status: "delivered" },
  );
  const [call] = rec.calls;
  assertEquals(call!.command, "xcrun");
  assertEquals(call!.args, ["simctl", "push", "booted", "app.jetlag", "-"]);
  assertEquals(JSON.parse(call!.stdin!), buildApnsPayload(message));

  const udid = "0B8E2B1F-7A1C-4F5E-9D3B-1A2B3C4D5E6F";
  await local.send(
    { platform: "ios", token: udid, bundleId: "app.jetlag" },
    message,
  );
  assertEquals(rec.calls[1]!.args[2], udid);
  assertEquals(local.sent.length, 2);
});

Deno.test("local driver broadcasts the FCM data payload to the debug receiver", async () => {
  const rec = recorder();
  const local = new LocalPushProvider({ now: () => NOW, run: rec.run });
  await local.send(android, message);
  const [call] = rec.calls;
  assertEquals(call!.command, "adb");
  assertEquals(call!.args.slice(0, 7), [
    "shell",
    "am",
    "broadcast",
    "-a",
    DEV_PUSH_ACTION,
    "-p",
    "app.jetlag",
  ]);
  assertEquals(call!.args[7], "--es");
  assertEquals(call!.args[8], "payload");
  const quoted = call!.args[9]!;
  assert(quoted.startsWith("'") && quoted.endsWith("'"));
  assertEquals(JSON.parse(quoted.slice(1, -1)), buildFcmData(message));

  await local.send({ ...android, token: "emulator-5554" }, message);
  assertEquals(rec.calls[1]!.args.slice(0, 2), ["-s", "emulator-5554"]);
});

Deno.test("local driver quotes apostrophes for the device shell", async () => {
  const rec = recorder();
  const local = new LocalPushProvider({ now: () => NOW, run: rec.run });
  await local.send(android, { ...message, body: "Don't stop." });
  assert(rec.calls[0]!.args[9]!.includes(`Don'\\''t`));
});

Deno.test("local driver records web pushes and fails quietly without a device", async () => {
  const rec = recorder();
  const local = new LocalPushProvider({ now: () => NOW, run: rec.run });
  assertEquals(
    await local.send({ platform: "web", token: "https://x.example" }, message),
    { status: "delivered" },
  );
  assertEquals(rec.calls.length, 0);
  rec.fail();
  assertEquals(await local.send(android, message), {
    status: "failed",
    retryable: false,
  });
  assertEquals(
    await local.send({ platform: "ios", token: "t" }, message),
    { status: "failed", retryable: false },
  );
});

Deno.test("the router sends by platform and fails without a provider", async () => {
  const rec = recorder();
  const local = new LocalPushProvider({ now: () => NOW, run: rec.run });
  const router = new RoutingPushProvider({ android: local });
  assertEquals(await router.send(android, message), { status: "delivered" });
  assertEquals(
    await router.send(ios, message),
    { status: "failed", retryable: false },
  );
});

Deno.test("PEM bodies decode to their DER bytes", () => {
  const der = pemToDer(
    "-----BEGIN PRIVATE KEY-----\nAQID\nBAU=\n-----END PRIVATE KEY-----\n",
  );
  assertEquals([...der], [1, 2, 3, 4, 5]);
});
