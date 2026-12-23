/** A rendered message. Text comes from the catalogs before it gets here (05 §7.3). */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SentMail extends MailMessage {
  id: string;
  sentAt: Temporal.Instant;
}

export interface Mailer {
  send(message: MailMessage): Promise<{ id: string }>;
}

/** Local driver that keeps messages in memory so tests can read them. */
export class MemoryMailer implements Mailer {
  readonly sent: SentMail[] = [];
  readonly #now: () => Temporal.Instant;

  constructor(now: () => Temporal.Instant) {
    this.#now = now;
  }

  send(message: MailMessage): Promise<{ id: string }> {
    const id = `mail-${this.sent.length + 1}`;
    this.sent.push({ ...message, id, sentAt: this.#now() });
    return Promise.resolve({ id });
  }
}

export interface SmtpMailerOptions {
  host: string;
  port: number;
  now: () => Temporal.Instant;
  /** Envelope and header sender. */
  from?: string;
  /** Gives up on a stuck server. */
  timeout?: Temporal.Duration;
}

export class SmtpError extends Error {
  readonly code = "mail.smtp_failed";
  constructor(message: string) {
    super(message);
    this.name = "SmtpError";
  }
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const ADDRESS = /^[^\s<>@,;:"()\\]+@[^\s<>@,;:"()\\]+$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * `MAIL=mailpit`: plain SMTP without authentication or TLS, to the local
 * Mailpit sink (05 §17.2). Messages are UTF-8, base64 encoded.
 */
export class SmtpMailer implements Mailer {
  readonly #options: Required<SmtpMailerOptions>;

  constructor(options: SmtpMailerOptions) {
    this.#options = {
      from: "JetLag <noreply@jetlag.localhost>",
      timeout: Temporal.Duration.from({ seconds: 10 }),
      ...options,
    };
  }

  async send(message: MailMessage): Promise<{ id: string }> {
    if (!ADDRESS.test(message.to)) throw new SmtpError("invalid recipient");
    const sender = this.#options.from.match(/<([^<>]+)>$/)?.[1] ??
      this.#options.from;
    const messageId = `${crypto.randomUUID()}@jetlag.localhost`;
    const data = this.#render(message, messageId);

    const { host, port, timeout } = this.#options;
    const conn = await Deno.connect({ hostname: host, port });
    const timer = setTimeout(
      () => conn.close(),
      timeout.total({ unit: "milliseconds" }),
    );
    try {
      const session = new SmtpSession(conn);
      await session.expect(220);
      await session.command("EHLO jetlag.localhost", 250);
      await session.command(`MAIL FROM:<${sender}>`, 250);
      await session.command(`RCPT TO:<${message.to}>`, 250);
      await session.command("DATA", 354);
      const queued = await session.command(`${data}\r\n.`, 250);
      await session.command("QUIT", 221).catch(() => {});
      return { id: queued.match(/queued as (\S+)/i)?.[1] ?? messageId };
    } catch (error) {
      if (error instanceof SmtpError) throw error;
      throw new SmtpError(
        error instanceof Error ? error.message : "connection failed",
      );
    } finally {
      clearTimeout(timer);
      try {
        conn.close();
      } catch {
        // Already closed.
      }
    }
  }

  #render(message: MailMessage, messageId: string): string {
    const headers = [
      `From: ${this.#options.from}`,
      `To: ${message.to}`,
      `Subject: ${encodeHeader(message.subject)}`,
      `Date: ${rfc5322Date(this.#options.now())}`,
      `Message-ID: <${messageId}>`,
      "MIME-Version: 1.0",
    ];
    const part = (type: string, body: string) =>
      [
        `Content-Type: ${type}; charset=utf-8`,
        "Content-Transfer-Encoding: base64",
        "",
        wrap(base64(body)),
      ].join("\r\n");
    let body: string;
    if (message.html === undefined) {
      body = part("text/plain", message.text);
    } else {
      const boundary = `=_${crypto.randomUUID()}`;
      headers.push(
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
      );
      body = [
        `--${boundary}`,
        part("text/plain", message.text),
        `--${boundary}`,
        part("text/html", message.html),
        `--${boundary}--`,
      ].join("\r\n");
    }
    // Base64 never starts a line with ".", so no dot-stuffing is needed.
    return `${headers.join("\r\n")}\r\n${
      message.html === undefined ? "" : "\r\n"
    }${body}`;
  }
}

class SmtpSession {
  readonly #conn: Deno.Conn;
  #buffer = "";

  constructor(conn: Deno.Conn) {
    this.#conn = conn;
  }

  async command(line: string, expected: number): Promise<string> {
    await this.#conn.write(encoder.encode(`${line}\r\n`));
    return this.expect(expected);
  }

  /** Reads one (possibly multi-line) reply and checks its code. */
  async expect(code: number): Promise<string> {
    const lines: string[] = [];
    while (true) {
      const line = await this.#readLine();
      lines.push(line);
      // "250-" continues the reply, "250 " ends it.
      if (line.length < 4 || line[3] !== "-") break;
    }
    const reply = lines.join("\n");
    if (Number(reply.slice(0, 3)) !== code) {
      throw new SmtpError(`expected ${code}, got: ${reply.slice(0, 200)}`);
    }
    return reply;
  }

  async #readLine(): Promise<string> {
    const chunk = new Uint8Array(1024);
    while (true) {
      const end = this.#buffer.indexOf("\r\n");
      if (end >= 0) {
        const line = this.#buffer.slice(0, end);
        this.#buffer = this.#buffer.slice(end + 2);
        return line;
      }
      const n = await this.#conn.read(chunk);
      if (n === null) throw new SmtpError("connection closed");
      this.#buffer += decoder.decode(chunk.subarray(0, n), { stream: true });
    }
  }
}

function base64(text: string): string {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function wrap(encoded: string): string {
  return encoded.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

/** RFC 2047 encoded-word for non-ASCII subjects. Rejects line breaks. */
function encodeHeader(value: string): string {
  if (/[\r\n]/.test(value)) throw new SmtpError("line break in header");
  return /^[\x20-\x7e]*$/.test(value) ? value : `=?utf-8?B?${base64(value)}?=`;
}

function rfc5322Date(instant: Temporal.Instant): string {
  const t = instant.toZonedDateTimeISO("UTC");
  const two = (n: number) => String(n).padStart(2, "0");
  return `${DAYS[t.dayOfWeek - 1]}, ${t.day} ${MONTHS[t.month - 1]} ${t.year} ${
    two(t.hour)
  }:${two(t.minute)}:${two(t.second)} +0000`;
}
