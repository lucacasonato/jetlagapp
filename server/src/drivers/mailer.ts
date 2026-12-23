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

/**
 * Local driver that keeps messages in memory so tests can read them.
 * TODO(PLAT-03): the Mailpit SMTP driver (`MAIL=mailpit`).
 */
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
