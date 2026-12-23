// Mailpit's HTTP API (05 §17.2): sign-in codes land here instead of in an inbox.
import { expectOk, type Fetch, poll } from "./env.ts";

export interface MailSummary {
  id: string;
  subject: string;
  to: string[];
  snippet: string;
}

export interface Mail extends MailSummary {
  text: string;
  html: string;
}

/**
 * Default pattern for a verification code: six digits standing alone.
 * TODO(AUTH-02): fix the pattern once the email template exists.
 */
export const CODE_PATTERN = /\b(\d{6})\b/;

export function extractCode(
  text: string,
  pattern: RegExp = CODE_PATTERN,
): string | undefined {
  return pattern.exec(text)?.[1];
}

interface ApiSummary {
  ID: string;
  Subject: string;
  Snippet: string;
  To: { Address: string }[];
}

export class MailpitClient {
  readonly #base: string;
  readonly #fetch: Fetch;

  constructor(baseUrl: string, fetchFn: Fetch = fetch) {
    this.#base = baseUrl.replace(/\/$/, "");
    this.#fetch = fetchFn;
  }

  /** Messages to `address`, newest first. */
  async messagesTo(address: string): Promise<MailSummary[]> {
    const query = encodeURIComponent(`to:"${address}"`);
    const response = await expectOk(
      await this.#fetch(`${this.#base}/api/v1/search?query=${query}`),
      "mailpit search",
    );
    const body = await response.json() as { messages: ApiSummary[] | null };
    return (body.messages ?? []).map((m) => ({
      id: m.ID,
      subject: m.Subject,
      snippet: m.Snippet,
      to: m.To.map((t) => t.Address),
    }));
  }

  async message(id: string): Promise<Mail> {
    const response = await expectOk(
      await this.#fetch(`${this.#base}/api/v1/message/${id}`),
      "mailpit message",
    );
    const m = await response.json() as ApiSummary & {
      Text: string;
      HTML: string;
    };
    return {
      id: m.ID,
      subject: m.Subject,
      snippet: m.Snippet,
      to: m.To.map((t) => t.Address),
      text: m.Text,
      html: m.HTML,
    };
  }

  /**
   * Waits for a message to `address` that isn't in `ignore` (ids from before
   * the action under test, see `knownIds`) and returns its code and id.
   */
  async waitForCode(
    address: string,
    options: {
      ignore?: ReadonlySet<string>;
      pattern?: RegExp;
      timeoutMs?: number;
    } = {},
  ): Promise<{ code: string; mail: Mail }> {
    return await poll(`mail to ${address}`, async () => {
      for (const summary of await this.messagesTo(address)) {
        if (options.ignore?.has(summary.id)) continue;
        const mail = await this.message(summary.id);
        const code = extractCode(mail.text || mail.snippet, options.pattern);
        if (code !== undefined) return { code, mail };
      }
      return undefined;
    }, { timeoutMs: options.timeoutMs ?? 10_000 });
  }

  /** Ids of the messages to `address` now, to pass as `ignore` later. */
  async knownIds(address: string): Promise<Set<string>> {
    return new Set((await this.messagesTo(address)).map((m) => m.id));
  }

  /** Every message with its body, for failure artifacts. */
  async dump(): Promise<Mail[]> {
    const response = await expectOk(
      await this.#fetch(`${this.#base}/api/v1/messages?limit=500`),
      "mailpit list",
    );
    const body = await response.json() as { messages: ApiSummary[] | null };
    return await Promise.all(
      (body.messages ?? []).map((m) => this.message(m.ID)),
    );
  }

  async clear(): Promise<void> {
    await expectOk(
      await this.#fetch(`${this.#base}/api/v1/messages`, { method: "DELETE" }),
      "mailpit clear",
    );
  }

  /**
   * Puts a message in the inbox without SMTP. For the harness's own checks;
   * the api sends the real ones over SMTP.
   */
  async inject(
    message: { to: string; subject: string; text: string },
  ): Promise<void> {
    await expectOk(
      await this.#fetch(`${this.#base}/api/v1/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          From: { Email: "e2e@jetlag.test" },
          To: [{ Email: message.to }],
          Subject: message.subject,
          Text: message.text,
        }),
      }),
      "mailpit send",
    );
  }
}
