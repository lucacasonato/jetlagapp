import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger } from "../log.ts";
import { BrevoError, BrevoMailer, parseSender } from "./mailer-brevo.ts";

const KEY = "xkeysib-0000000000000000-AAAAAAAAAAAAAAAA";
const ADDRESS = "player@example.com";
const config = {
  apiKey: KEY,
  from: "JetLag <noreply@mail.jetlag.example>",
};
const message = {
  to: ADDRESS,
  subject: "Your code is 123456",
  text: "Code 123456",
  html: "<p>Code 123456</p>",
};

interface Call {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: Record<string, unknown>;
}

type Reply = Response | Error;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const ok = (id = "<msg-1@smtp-relay.mailin.fr>") =>
  json(201, { messageId: id });

/** Replies in order. The last reply repeats. */
function setup(replies: Reply[]) {
  const calls: Call[] = [];
  const lines: Record<string, unknown>[] = [];
  const sleeps: number[] = [];
  const logger = new Logger({
    clock: new FakeClock(Temporal.Instant.from("2026-12-24T10:00:00Z")),
    sink: (line) => lines.push(JSON.parse(line)),
  });
  const fetcher: typeof fetch = (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(reply.clone());
  };
  const mailer = new BrevoMailer({
    config,
    logger,
    fetch: fetcher,
    hashAddress: (address) => Promise.resolve(`hash-of-${address.length}`),
    sleep: (duration) => {
      sleeps.push(duration.total({ unit: "milliseconds" }));
      return Promise.resolve();
    },
  });
  return { mailer, calls, lines, sleeps };
}

Deno.test("sends one message with the api-key header", async () => {
  const { mailer, calls, lines } = setup([ok("abc")]);
  assertEquals(await mailer.send(message), { id: "abc" });
  assertEquals(calls.length, 1);
  const [call] = calls;
  assertEquals(call!.url, "https://api.brevo.com/v3/smtp/email");
  assertEquals(call!.method, "POST");
  assertEquals(call!.headers.get("api-key"), KEY);
  assertEquals(call!.body, {
    sender: { email: "noreply@mail.jetlag.example", name: "JetLag" },
    to: [{ email: ADDRESS }],
    subject: message.subject,
    textContent: message.text,
    htmlContent: message.html,
  });
  assertEquals(lines, []);
});

Deno.test("a text-only message gets an escaped HTML part", async () => {
  const { mailer, calls } = setup([ok()]);
  await mailer.send({ to: ADDRESS, subject: "s", text: "a <b> & c" });
  const html = String(calls[0]!.body.htmlContent);
  assertEquals(html.includes("a &lt;b&gt; &amp; c"), true);
  assertEquals(html.includes("<b>"), false);
  assertEquals(calls[0]!.body.textContent, "a <b> & c");
});

Deno.test("the request carries no tags, templates or tracking fields", async () => {
  const { mailer, calls } = setup([ok()]);
  await mailer.send(message);
  assertEquals(
    Object.keys(calls[0]!.body).sort(),
    ["htmlContent", "sender", "subject", "textContent", "to"],
  );
});

Deno.test("parseSender splits the header sender", () => {
  assertEquals(parseSender("noreply@a.example"), {
    email: "noreply@a.example",
  });
  assertEquals(parseSender("  JetLag <noreply@a.example> "), {
    email: "noreply@a.example",
    name: "JetLag",
  });
  assertEquals(parseSender("<noreply@a.example>"), {
    email: "noreply@a.example",
  });
  for (
    const bad of [
      "nope",
      "a@b.c, d@e.f",
      "Name <a@b.c> <d@e.f>",
      `${"n".repeat(71)} <a@b.c>`,
      "",
    ]
  ) {
    assertEquals(parseSender(bad), undefined, bad);
  }
});

Deno.test("the mailer refuses a sender Brevo cannot take", () => {
  assertThrows(
    () => new BrevoMailer({ config: { apiKey: KEY, from: "nope" } }),
    TypeError,
  );
});

Deno.test("rejects anything but one plain address without calling Brevo", async () => {
  const { mailer, calls } = setup([ok()]);
  for (
    const to of [
      "a@example.com, b@example.com",
      "Name <a@example.com>",
      "a@example.com\r\nBcc: b@example.com",
      "nope",
    ]
  ) {
    const error = await assertRejects(
      () => mailer.send({ ...message, to }),
      BrevoError,
    );
    assertEquals([error.reason, error.permanent], ["recipient_rejected", true]);
  }
  assertEquals(calls.length, 0);
});

Deno.test("retries 5xx and network errors with doubling backoff", async () => {
  const { mailer, calls, lines, sleeps } = setup([
    json(503, { code: "service_unavailable", message: "down" }),
    new TypeError("connection reset"),
    ok("late"),
  ]);
  assertEquals(await mailer.send(message), { id: "late" });
  assertEquals(calls.length, 3);
  assertEquals(sleeps, [250, 500]);
  assertEquals(lines.map((l) => [l.event, l.attempt, l.status]), [
    ["mail.retry", 1, 503],
    ["mail.retry", 2, 0],
  ]);
});

Deno.test("retries 429 and gives up after the last try", async () => {
  const { mailer, calls, lines, sleeps } = setup([
    json(429, { code: "too_many_requests", message: "slow down" }),
  ]);
  const error = await assertRejects(() => mailer.send(message), BrevoError);
  assertEquals([error.reason, error.permanent, error.status], [
    "unavailable",
    false,
    429,
  ]);
  assertEquals(calls.length, 3);
  assertEquals(sleeps, [250, 500]);
  const last = lines.at(-1)!;
  assertEquals([last.event, last.level, last.attempts, last.errorCode], [
    "mail.failed",
    "error",
    3,
    "too_many_requests",
  ]);
});

Deno.test("a timeout is retried", async () => {
  const { mailer, calls } = setup([
    new DOMException("timed out", "TimeoutError"),
    ok("after"),
  ]);
  assertEquals(await mailer.send(message), { id: "after" });
  assertEquals(calls.length, 2);
});

Deno.test("a 400 about the recipient is permanent and logs a hash, not the address", async () => {
  const { mailer, calls, lines } = setup([
    json(400, {
      code: "invalid_parameter",
      message: `valid email address is required in to: ${ADDRESS}`,
    }),
  ]);
  const error = await assertRejects(() => mailer.send(message), BrevoError);
  assertEquals(
    [error.reason, error.permanent, error.status, error.brevoCode],
    ["recipient_rejected", true, 400, "invalid_parameter"],
  );
  assertEquals(calls.length, 1);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]!.event, "mail.recipient_rejected");
  assertEquals(lines[0]!.addr, "hash-of-18");
  assertEquals(lines[0]!.errorCode, "invalid_parameter");
  const text = JSON.stringify(lines) + error.message + String(error.stack);
  assertEquals(text.includes("example.com"), false);
});

Deno.test("a bad key, no credits or an unverified sender is permanent and logged as an error", async () => {
  for (
    const [status, code, text] of [
      [401, "unauthorized", "Key not found"],
      [402, "not_enough_credits", "Your account has no credits"],
      [403, "permission_denied", "IP not authorised"],
      [400, "invalid_parameter", "Sender is not valid or inactive"],
      [400, "account_under_validation", "Account is being validated"],
      [406, "not_acceptable", "Content-Type must be application/json"],
    ] as const
  ) {
    const { mailer, calls, lines } = setup([
      json(status, { code, message: text }),
    ]);
    const error = await assertRejects(
      () => mailer.send(message),
      BrevoError,
    );
    assertEquals([error.reason, error.permanent], ["rejected", true]);
    assertEquals(calls.length, 1, code);
    assertEquals(lines.length, 1, code);
    assertEquals(lines[0]!.event, "mail.failed");
    assertEquals(lines[0]!.errorCode, code);
  }
});

Deno.test("an error code that is not a plain code is not kept", async () => {
  const { mailer, lines } = setup([
    json(400, { code: `bad ${ADDRESS}`, message: "Sender is not valid" }),
  ]);
  const error = await assertRejects(() => mailer.send(message), BrevoError);
  assertEquals(error.brevoCode, undefined);
  assertEquals(JSON.stringify(lines).includes("example.com"), false);
});

Deno.test("a 2xx that is not a clear success is not retried", async () => {
  for (
    const reply of [
      json(201, {}),
      json(201, { messageId: "" }),
      json(201, { messageId: 7 }),
      json(202, { messageId: "<scheduled@x>" }),
      json(200, { messageId: "<x@y>" }),
      new Response("ok", { status: 201 }),
    ]
  ) {
    const { mailer, calls } = setup([reply]);
    const error = await assertRejects(() => mailer.send(message), BrevoError);
    assertEquals([error.reason, error.permanent], ["bad_response", true]);
    assertEquals(calls.length, 1);
  }
});

Deno.test("a non-JSON gateway error is transient", async () => {
  const { mailer, calls } = setup([
    new Response("<html>bad gateway</html>", { status: 502 }),
    ok("after"),
  ]);
  assertEquals(await mailer.send(message), { id: "after" });
  assertEquals(calls.length, 2);
});

Deno.test("logs never carry the key, the code or the address", async () => {
  const replies: Reply[][] = [
    [json(500, { code: "internal", message: `oops ${ADDRESS} 123456` })],
    [json(400, { code: "invalid_parameter", message: `bad to ${ADDRESS}` })],
    [json(401, { code: "unauthorized", message: `key ${KEY}` })],
    [json(201, { messageId: "", note: ADDRESS })],
    [new TypeError(`fetch ${ADDRESS} ${KEY} failed`)],
  ];
  for (const set of replies) {
    const { mailer, lines } = setup(set);
    const error = await assertRejects(() => mailer.send(message), BrevoError);
    const text = JSON.stringify(lines) + error.message + String(error.stack);
    assertEquals(lines.length > 0, true);
    for (const secret of [KEY, "123456", "example.com", "xkeysib"]) {
      assertEquals(text.includes(secret), false, secret);
    }
  }
});
