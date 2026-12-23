import { assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { SmtpError, SmtpMailer } from "./mailer.ts";

const now = () => Temporal.Instant.from("2026-12-23T15:04:05Z");

interface Received {
  commands: string[];
  data: string;
}

/** A just-enough SMTP server on a random loopback port. */
function fakeSmtp(options: { rejectRcpt?: boolean } = {}) {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const received: Received = { commands: [], data: "" };
  const done = (async () => {
    const conn = await listener.accept();
    const enc = new TextEncoder();
    const reply = (text: string) => conn.write(enc.encode(text + "\r\n"));
    await reply("220 fake ESMTP");
    let buffer = "";
    let inData = false;
    const chunk = new Uint8Array(4096);
    while (true) {
      const n = await conn.read(chunk);
      if (n === null) break;
      buffer += new TextDecoder().decode(chunk.subarray(0, n));
      let end;
      while (!inData && (end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        received.commands.push(line);
        if (line.startsWith("EHLO")) {
          await reply("250-fake\r\n250 8BITMIME");
        } else if (line.startsWith("RCPT") && options.rejectRcpt) {
          await reply("550 no such user");
        } else if (line === "DATA") {
          inData = true;
          await reply("354 go ahead");
        } else if (line === "QUIT") {
          await reply("221 bye");
          conn.close();
          return;
        } else await reply("250 OK");
      }
      end = buffer.indexOf("\r\n.\r\n");
      if (inData && end >= 0) {
        received.data = buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        inData = false;
        await reply("250 OK: queued as abc123");
      }
    }
  })();
  return {
    port: (listener.addr as Deno.NetAddr).port,
    received,
    async close() {
      try {
        listener.close();
      } catch {
        // Already closed.
      }
      await done.catch(() => {});
    },
  };
}

function decodeBase64(body: string): string {
  const bytes = Uint8Array.from(
    atob(body.replace(/\s+/g, "")),
    (c) => c.charCodeAt(0),
  );
  return new TextDecoder().decode(bytes);
}

Deno.test("SmtpMailer sends a text message", async () => {
  const smtp = fakeSmtp();
  try {
    const mailer = new SmtpMailer({ host: "127.0.0.1", port: smtp.port, now });
    const result = await mailer.send({
      to: "player@example.com",
      subject: "Your code",
      text: "Code: 123456",
    });
    assertEquals(result, { id: "abc123" });
    await smtp.close();
    assertEquals(smtp.received.commands, [
      "EHLO jetlag.localhost",
      "MAIL FROM:<noreply@jetlag.localhost>",
      "RCPT TO:<player@example.com>",
      "DATA",
      "QUIT",
    ]);
    const [head, body] = smtp.received.data.split("\r\n\r\n");
    assertStringIncludes(head, "To: player@example.com");
    assertStringIncludes(head, "Subject: Your code");
    assertStringIncludes(head, "Date: Wed, 23 Dec 2026 15:04:05 +0000");
    assertStringIncludes(head, "Content-Type: text/plain; charset=utf-8");
    assertEquals(decodeBase64(body), "Code: 123456");
  } finally {
    await smtp.close();
  }
});

Deno.test("SmtpMailer sends multipart with a non-ASCII subject", async () => {
  const smtp = fakeSmtp();
  try {
    const mailer = new SmtpMailer({ host: "127.0.0.1", port: smtp.port, now });
    await mailer.send({
      to: "player@example.com",
      subject: "Ihr Code für die Jagd",
      text: "Code: 1\n.\nline starting with a dot",
      html: "<p>Code: 1</p>",
    });
    await smtp.close();
    const data = smtp.received.data;
    assertStringIncludes(data, "Subject: =?utf-8?B?");
    assertStringIncludes(data, "multipart/alternative");
    const parts = data.split(/--=_[0-9a-f-]{36}(?:--)?(?:\r\n)?/).slice(1);
    const text = parts.find((p) => p.includes("text/plain"))!;
    const html = parts.find((p) => p.includes("text/html"))!;
    assertEquals(
      decodeBase64(text.split("\r\n\r\n")[1]),
      "Code: 1\n.\nline starting with a dot",
    );
    assertEquals(decodeBase64(html.split("\r\n\r\n")[1]), "<p>Code: 1</p>");
    const subject = data.match(/Subject: =\?utf-8\?B\?(.*?)\?=/)![1];
    assertEquals(decodeBase64(subject), "Ihr Code für die Jagd");
  } finally {
    await smtp.close();
  }
});

Deno.test("SmtpMailer surfaces server rejections", async () => {
  const smtp = fakeSmtp({ rejectRcpt: true });
  try {
    const mailer = new SmtpMailer({ host: "127.0.0.1", port: smtp.port, now });
    await assertRejects(
      () => mailer.send({ to: "a@example.com", subject: "s", text: "t" }),
      SmtpError,
      "550",
    );
  } finally {
    await smtp.close();
  }
});

Deno.test("SmtpMailer refuses header injection", async () => {
  const mailer = new SmtpMailer({ host: "127.0.0.1", port: 1, now });
  await assertRejects(
    () =>
      mailer.send({
        to: "a@example.com\r\nBcc: x@example.com",
        subject: "s",
        text: "t",
      }),
    SmtpError,
    "recipient",
  );
  await assertRejects(
    () =>
      mailer.send({ to: "a@example.com", subject: "s\r\nBcc: x", text: "t" }),
    SmtpError,
    "line break",
  );
});
