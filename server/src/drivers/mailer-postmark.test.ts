import { assertEquals, assertRejects } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { Logger } from "../log.ts";
import { PostmarkError, PostmarkMailer } from "./mailer-postmark.ts";

const TOKEN = "00000000-0000-4000-8000-000000000000";
const ADDRESS = "player@example.com";
const config = {
  serverToken: TOKEN,
  messageStream: "outbound",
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
  headers: Headers;
  body: Record<string, unknown>;
}

type Reply = Response | Error;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const ok = (id = "msg-1") =>
  json(200, {
    ErrorCode: 0,
    Message: "OK",
    MessageID: id,
    To: ADDRESS,
  });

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
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (reply instanceof Error) return Promise.reject(reply);
    return Promise.resolve(reply.clone());
  };
  const mailer = new PostmarkMailer({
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

Deno.test("sends one message with the server token and the stream", async () => {
  const { mailer, calls, lines } = setup([ok("abc")]);
  assertEquals(await mailer.send(message), { id: "abc" });
  assertEquals(calls.length, 1);
  const [call] = calls;
  assertEquals(call!.url, "https://api.postmarkapp.com/email");
  assertEquals(call!.headers.get("X-Postmark-Server-Token"), TOKEN);
  assertEquals(call!.body, {
    From: config.from,
    To: ADDRESS,
    Subject: message.subject,
    TextBody: message.text,
    HtmlBody: message.html,
    MessageStream: "outbound",
    TrackOpens: false,
    TrackLinks: "None",
  });
  assertEquals(lines, []);
});

Deno.test("leaves HtmlBody out of a text-only message", async () => {
  const { mailer, calls } = setup([ok()]);
  await mailer.send({ to: ADDRESS, subject: "s", text: "t" });
  assertEquals("HtmlBody" in calls[0]!.body, false);
});

Deno.test("rejects anything but one plain address without calling Postmark", async () => {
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
      PostmarkError,
    );
    assertEquals([error.reason, error.permanent], ["recipient_rejected", true]);
  }
  assertEquals(calls.length, 0);
});

Deno.test("retries 5xx and network errors with doubling backoff", async () => {
  const { mailer, calls, lines, sleeps } = setup([
    json(503, { ErrorCode: 0, Message: "down" }),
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
    json(429, { ErrorCode: 0, Message: "slow down" }),
  ]);
  const error = await assertRejects(() => mailer.send(message), PostmarkError);
  assertEquals([error.reason, error.permanent, error.status], [
    "unavailable",
    false,
    429,
  ]);
  assertEquals(calls.length, 3);
  assertEquals(sleeps, [250, 500]);
  const last = lines.at(-1)!;
  assertEquals([last.event, last.level, last.attempts], [
    "mail.failed",
    "error",
    3,
  ]);
});

Deno.test("InactiveRecipient is permanent and logs a hash, not the address", async () => {
  const { mailer, calls, lines } = setup([
    json(422, {
      ErrorCode: 406,
      Message:
        `You tried to send to a recipient that has been marked as inactive. Found inactive addresses: ${ADDRESS}.`,
    }),
  ]);
  const error = await assertRejects(() => mailer.send(message), PostmarkError);
  assertEquals(
    [error.reason, error.permanent, error.status, error.postmarkCode],
    ["recipient_rejected", true, 422, 406],
  );
  assertEquals(calls.length, 1);
  assertEquals(lines.length, 1);
  assertEquals(lines[0]!.event, "mail.recipient_rejected");
  assertEquals(lines[0]!.addr, "hash-of-18");
  assertEquals(lines[0]!.errorCode, 406);
  const text = JSON.stringify(lines) + error.message + String(error.stack);
  assertEquals(text.includes("example.com"), false);
});

Deno.test("a bad token or unverified sender is permanent and logged as an error", async () => {
  for (
    const [status, code] of [[401, 10], [422, 400], [422, 401], [422, 300]]
  ) {
    const { mailer, calls, lines } = setup([
      json(status!, { ErrorCode: code, Message: "no" }),
    ]);
    const error = await assertRejects(
      () => mailer.send(message),
      PostmarkError,
    );
    assertEquals(error.permanent, true);
    assertEquals(calls.length, 1);
    assertEquals(lines.length, 1);
    assertEquals(
      lines[0]!.event,
      code === 300 ? "mail.recipient_rejected" : "mail.failed",
    );
  }
});

Deno.test("a 200 that is not a success is not retried", async () => {
  const { mailer, calls } = setup([json(200, { ErrorCode: 0 })]);
  const error = await assertRejects(() => mailer.send(message), PostmarkError);
  assertEquals([error.reason, error.permanent], ["bad_response", true]);
  assertEquals(calls.length, 1);
});

Deno.test("a non-JSON gateway error is transient", async () => {
  const { mailer, calls } = setup([
    new Response("<html>bad gateway</html>", { status: 502 }),
    ok("after"),
  ]);
  assertEquals(await mailer.send(message), { id: "after" });
  assertEquals(calls.length, 2);
});

Deno.test("logs never carry the token, the code or the address", async () => {
  const { mailer, lines } = setup([
    json(500, { ErrorCode: 0, Message: `oops ${ADDRESS}` }),
  ]);
  await assertRejects(() => mailer.send(message), PostmarkError);
  const text = JSON.stringify(lines);
  for (const secret of [TOKEN, "123456", "example.com"]) {
    assertEquals(text.includes(secret), false, secret);
  }
});
