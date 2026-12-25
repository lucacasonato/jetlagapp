import type { Logger } from "../log.ts";
import type { Mailer, MailMessage } from "./mailer.ts";

/** `MAIL=brevo` settings. The API key is a sealed Railway variable. */
export interface BrevoConfig {
  apiKey: string;
  /** Header sender: `addr@host` or `Name <addr@host>`. Its domain must be verified. */
  from: string;
}

export interface BrevoMailerOptions {
  config: BrevoConfig;
  logger?: Logger;
  /**
   * Keyed hash of a recipient address for the logs. Addresses themselves are
   * never logged. Without it the events carry no address field.
   */
  hashAddress?: (address: string) => Promise<string>;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Defaults to `https://api.brevo.com`. */
  baseUrl?: string;
  /** Tries per message, including the first. */
  attempts?: number;
  /** Wait before the second try. It doubles for each later one. */
  backoff?: Temporal.Duration;
  /** Per request. */
  timeout?: Temporal.Duration;
  /** For tests. */
  sleep?: (duration: Temporal.Duration) => Promise<void>;
}

export type BrevoFailure =
  /** Brevo refuses this recipient as invalid. */
  | "recipient_rejected"
  /** Brevo refuses us: bad key, unverified sender, no credits, malformed request. Needs an operator. */
  | "rejected"
  /** Network error, timeout, 429 or 5xx, still failing after the last try. */
  | "unavailable"
  /** Brevo answered 2xx with something that is not a clear success. */
  | "bad_response";

/**
 * The message was not sent. `permanent` errors are not worth retrying: the
 * same message would fail the same way. The message text never contains the
 * recipient or Brevo's own error text (it can quote the address).
 */
export class BrevoError extends Error {
  readonly code = "mail.brevo_failed";
  constructor(
    readonly reason: BrevoFailure,
    readonly permanent: boolean,
    /** HTTP status, or 0 if there was no response. */
    readonly status: number,
    /** Brevo's error `code` (for example `unauthorized`), if it sent a plain one. */
    readonly brevoCode?: string,
  ) {
    super(`brevo ${reason}`);
    this.name = "BrevoError";
  }
}

const ADDRESS = /^[^\s<>@,;:"()\\]+@[^\s<>@,;:"()\\]+$/;
const DEFAULT_BASE_URL = "https://api.brevo.com";
/** Brevo takes at most 70 characters of sender name. */
const MAX_SENDER_NAME = 70;
/** Only short snake_case codes are kept: they are never free text. */
const PLAIN_CODE = /^[a-z_]{1,40}$/;

/**
 * Splits `addr@host` or `Name <addr@host>` into Brevo's sender object.
 * Returns undefined for anything else, or a name Brevo would refuse.
 */
export function parseSender(
  from: string,
): { email: string; name?: string } | undefined {
  const match = /^(?:([^<>]*)<([^<>]+)>|([^<>\s]+))$/.exec(from.trim());
  if (match === null) return undefined;
  const email = (match[2] ?? match[3])!.trim();
  if (!ADDRESS.test(email)) return undefined;
  const name = match[1]?.trim();
  if (name === undefined || name === "") return { email };
  if (name.length > MAX_SENDER_NAME) return undefined;
  return { email, name };
}

/**
 * Sends through Brevo's transactional API (`POST /v3/smtp/email`, EU).
 *
 * Brevo has no per-message switch for tracking (only an Enterprise-only
 * `removeTrackingPixel`, and nothing for links). Tracking is turned off for
 * the account in Brevo's transactional settings: `deploy/railway/mail.md`.
 * The request carries no tags, templates or contact attributes, so nothing
 * but the message itself reaches Brevo.
 *
 * Transient failures are retried with exponential backoff. Brevo is believed
 * to accept mail to a blocklisted address with a 201 and drop it afterwards,
 * so that case is not visible here. Only a 400 whose text is about the
 * recipient is reported as `recipient_rejected`, with a keyed hash of the
 * address in the log.
 */
export class BrevoMailer implements Mailer {
  readonly #apiKey: string;
  readonly #sender: { email: string; name?: string };
  readonly #logger: Logger | undefined;
  readonly #hash: ((address: string) => Promise<string>) | undefined;
  readonly #fetch: typeof fetch;
  readonly #baseUrl: string;
  readonly #attempts: number;
  readonly #backoff: Temporal.Duration;
  readonly #timeout: Temporal.Duration;
  readonly #sleep: (duration: Temporal.Duration) => Promise<void>;

  constructor(options: BrevoMailerOptions) {
    const sender = parseSender(options.config.from);
    if (sender === undefined) {
      throw new TypeError("brevo: from must be addr@host or Name <addr@host>");
    }
    this.#apiKey = options.config.apiKey;
    this.#sender = sender;
    this.#logger = options.logger;
    this.#hash = options.hashAddress;
    this.#fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.#baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.#attempts = options.attempts ?? 3;
    this.#backoff = options.backoff ?? Temporal.Duration.from({
      milliseconds: 250,
    });
    this.#timeout = options.timeout ?? Temporal.Duration.from({ seconds: 10 });
    this.#sleep = options.sleep ??
      ((duration) =>
        new Promise((resolve) =>
          setTimeout(resolve, duration.total({ unit: "milliseconds" }))
        ));
  }

  async send(message: MailMessage): Promise<{ id: string }> {
    // Exactly one plain address: the API takes a list, and a display name or
    // a second address in the string would change who gets the message.
    if (!ADDRESS.test(message.to)) {
      throw new BrevoError("recipient_rejected", true, 0);
    }
    const body = JSON.stringify({
      sender: this.#sender,
      to: [{ email: message.to }],
      subject: message.subject,
      textContent: message.text,
      // Brevo requires `htmlContent` without a template. Plain text is
      // escaped into a minimal page.
      htmlContent: message.html ?? escapeHtml(message.text),
    });

    let delay = this.#backoff;
    for (let attempt = 1;; attempt++) {
      const outcome = await this.#attempt(body, message.to);
      if (outcome.id !== undefined) return { id: outcome.id };
      const error = outcome.error;
      if (error.permanent) {
        await this.#logPermanent(error, message.to, attempt);
        throw error;
      }
      if (attempt >= this.#attempts) {
        this.#logger?.error("mail.failed", {
          errorName: error.name,
          reason: error.reason,
          status: error.status,
          errorCode: error.brevoCode,
          attempts: attempt,
        });
        throw error;
      }
      this.#logger?.warn("mail.retry", {
        reason: error.reason,
        status: error.status,
        errorCode: error.brevoCode,
        attempt,
      });
      await this.#sleep(delay);
      delay = delay.add(delay);
    }
  }

  /** One request. Returns the message id, or the error that classifies the failure. */
  async #attempt(
    body: string,
    to: string,
  ): Promise<
    { id: string; error?: never } | { id?: never; error: BrevoError }
  > {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/v3/smtp/email`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "api-key": this.#apiKey,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(
          this.#timeout.total({ unit: "milliseconds" }),
        ),
      });
    } catch {
      return { error: new BrevoError("unavailable", false, 0) };
    }

    let json:
      | { code?: unknown; message?: unknown; messageId?: unknown }
      | undefined;
    try {
      const parsed: unknown = await response.json();
      if (parsed !== null && typeof parsed === "object") {
        json = parsed as typeof json;
      }
    } catch {
      // Not JSON, for example an error page from a proxy.
    }
    const code = typeof json?.code === "string" && PLAIN_CODE.test(json.code)
      ? json.code
      : undefined;
    const { status } = response;

    if (response.ok) {
      // 201 is "sent". 202 means scheduled, which we never ask for.
      if (
        status === 201 && typeof json?.messageId === "string" &&
        json.messageId !== ""
      ) {
        return { id: json.messageId };
      }
      // Sent or not, we cannot tell. Do not retry: that could send twice.
      return { error: new BrevoError("bad_response", true, status) };
    }
    if (status === 429 || status >= 500 || status === 408) {
      return { error: new BrevoError("unavailable", false, status, code) };
    }
    if (status === 400 && aboutRecipient(json?.message, to)) {
      return {
        error: new BrevoError("recipient_rejected", true, status, code),
      };
    }
    return { error: new BrevoError("rejected", true, status, code) };
  }

  async #logPermanent(
    error: BrevoError,
    to: string,
    attempts: number,
  ): Promise<void> {
    if (this.#logger === undefined) return;
    if (error.reason === "recipient_rejected") {
      this.#logger.warn("mail.recipient_rejected", {
        addr: await this.#hash?.(to).catch(() => undefined),
        status: error.status,
        errorCode: error.brevoCode,
      });
      return;
    }
    // Bad key or unverified sender: nothing will go out until someone acts.
    this.#logger.error("mail.failed", {
      errorName: error.name,
      reason: error.reason,
      status: error.status,
      errorCode: error.brevoCode,
      attempts,
    });
  }
}

/**
 * Brevo's 400 text names the field it dislikes. Best effort: it only picks
 * the log event. A 400 is permanent either way.
 */
function aboutRecipient(text: unknown, to: string): boolean {
  if (typeof text !== "string") return false;
  return text.toLowerCase().includes(to.toLowerCase()) ||
    /\brecipient|\b(?:in|field) "?to\b/i.test(text);
}

function escapeHtml(text: string): string {
  const escaped = text.replace(/[&<>"']/g, (c) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]!);
  return `<pre style="font-family:inherit;white-space:pre-wrap">${escaped}</pre>`;
}
