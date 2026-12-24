import type { Logger } from "../log.ts";
import type { Mailer, MailMessage } from "./mailer.ts";

/** `MAIL=postmark` settings. The token is a sealed Railway variable. */
export interface PostmarkConfig {
  serverToken: string;
  /** Message stream id. Sign-in and account mail go through a transactional stream. */
  messageStream: string;
  /** Header sender: `addr@host` or `Name <addr@host>`. Its domain must be verified. */
  from: string;
}

export interface PostmarkMailerOptions {
  config: PostmarkConfig;
  logger?: Logger;
  /**
   * Keyed hash of a recipient address for the logs. Addresses themselves are
   * never logged. Without it the events carry no address field.
   */
  hashAddress?: (address: string) => Promise<string>;
  /** For tests. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Defaults to `https://api.postmarkapp.com`. */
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

export type PostmarkFailure =
  /** Postmark refuses this recipient: inactive after a bounce or complaint, or invalid. */
  | "recipient_rejected"
  /** Postmark refuses us: bad token, unverified sender, malformed request. Needs an operator. */
  | "rejected"
  /** Network error, timeout, 429 or 5xx, still failing after the last try. */
  | "unavailable"
  /** Postmark answered 200 with something that is not a success. */
  | "bad_response";

/**
 * The message was not sent. `permanent` errors are not worth retrying: the
 * same message would fail the same way. The message text never contains the
 * recipient or Postmark's own error text (it quotes the address).
 */
export class PostmarkError extends Error {
  readonly code = "mail.postmark_failed";
  constructor(
    readonly reason: PostmarkFailure,
    readonly permanent: boolean,
    /** HTTP status, or 0 if there was no response. */
    readonly status: number,
    /** Postmark's `ErrorCode`, if it sent one. */
    readonly postmarkCode?: number,
  ) {
    super(`postmark ${reason}`);
    this.name = "PostmarkError";
  }
}

// Postmark ErrorCodes about the recipient (api documentation, "Error codes").
const INVALID_EMAIL = 300;
const INACTIVE_RECIPIENT = 406;

const ADDRESS = /^[^\s<>@,;:"()\\]+@[^\s<>@,;:"()\\]+$/;
const DEFAULT_BASE_URL = "https://api.postmarkapp.com";

/**
 * Sends through Postmark's HTTP API (`POST /email`). Open and link tracking
 * are off: tracking would rewrite the magic link and add a pixel to a message
 * that holds a sign-in code.
 *
 * Transient failures are retried with exponential backoff. A hard-bounced
 * address becomes inactive at Postmark, and its next send fails with
 * `InactiveRecipient`: that is permanent and is logged once, with a keyed hash
 * of the address.
 */
export class PostmarkMailer implements Mailer {
  readonly #config: PostmarkConfig;
  readonly #logger: Logger | undefined;
  readonly #hash: ((address: string) => Promise<string>) | undefined;
  readonly #fetch: typeof fetch;
  readonly #baseUrl: string;
  readonly #attempts: number;
  readonly #backoff: Temporal.Duration;
  readonly #timeout: Temporal.Duration;
  readonly #sleep: (duration: Temporal.Duration) => Promise<void>;

  constructor(options: PostmarkMailerOptions) {
    this.#config = options.config;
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
    // `To` takes a comma-separated list, so anything but one plain address
    // would send the message to more people.
    if (!ADDRESS.test(message.to)) {
      throw new PostmarkError("recipient_rejected", true, 0);
    }
    const body = JSON.stringify({
      From: this.#config.from,
      To: message.to,
      Subject: message.subject,
      TextBody: message.text,
      ...(message.html === undefined ? {} : { HtmlBody: message.html }),
      MessageStream: this.#config.messageStream,
      TrackOpens: false,
      TrackLinks: "None",
    });

    let delay = this.#backoff;
    for (let attempt = 1;; attempt++) {
      const outcome = await this.#attempt(body);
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
          errorCode: error.postmarkCode,
          attempts: attempt,
        });
        throw error;
      }
      this.#logger?.warn("mail.retry", {
        reason: error.reason,
        status: error.status,
        errorCode: error.postmarkCode,
        attempt,
      });
      await this.#sleep(delay);
      delay = delay.add(delay);
    }
  }

  /** One request. Returns the message id, or the error that classifies the failure. */
  async #attempt(
    body: string,
  ): Promise<
    { id: string; error?: never } | { id?: never; error: PostmarkError }
  > {
    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/email`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Postmark-Server-Token": this.#config.serverToken,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(
          this.#timeout.total({ unit: "milliseconds" }),
        ),
      });
    } catch {
      return { error: new PostmarkError("unavailable", false, 0) };
    }

    let json: { ErrorCode?: unknown; MessageID?: unknown } | undefined;
    try {
      const parsed: unknown = await response.json();
      if (parsed !== null && typeof parsed === "object") {
        json = parsed as typeof json;
      }
    } catch {
      // Not JSON, for example an error page from a proxy.
    }
    const code = typeof json?.ErrorCode === "number"
      ? json.ErrorCode
      : undefined;
    const { status } = response;

    if (response.ok) {
      if (code === 0 && typeof json?.MessageID === "string") {
        return { id: json.MessageID };
      }
      // Sent or not, we cannot tell. Do not retry: that could send twice.
      return { error: new PostmarkError("bad_response", true, status, code) };
    }
    if (status === 429 || status >= 500 || status === 408) {
      return { error: new PostmarkError("unavailable", false, status, code) };
    }
    if (code === INACTIVE_RECIPIENT || code === INVALID_EMAIL) {
      return {
        error: new PostmarkError("recipient_rejected", true, status, code),
      };
    }
    return { error: new PostmarkError("rejected", true, status, code) };
  }

  async #logPermanent(
    error: PostmarkError,
    to: string,
    attempts: number,
  ): Promise<void> {
    if (this.#logger === undefined) return;
    if (error.reason === "recipient_rejected") {
      this.#logger.warn("mail.recipient_rejected", {
        addr: await this.#hash?.(to).catch(() => undefined),
        status: error.status,
        errorCode: error.postmarkCode,
      });
      return;
    }
    // Bad token or unverified sender: nothing will go out until someone acts.
    this.#logger.error("mail.failed", {
      errorName: error.name,
      reason: error.reason,
      status: error.status,
      errorCode: error.postmarkCode,
      attempts,
    });
  }
}
