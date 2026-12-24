// Emails about the account's data (05 §5.6). Text comes from
// `messages/<locale>/account.json`. The export mail has no link: it tells the
// person to open the app, where the download link is made fresh.
import type { Mailer } from "../drivers/mailer.ts";
import account from "../../../messages/en/account.json" with { type: "json" };
import { JsonPushCatalog } from "../push/render.ts";

export type AccountMail = "deleted" | "exportReady";

/**
 * What game histories show for a deleted account (05 §5.6). The user row keeps
 * only its id, so whatever renders a player name looks up this key instead.
 */
export const DELETED_PLAYER_KEY = "account.deletedPlayer.name";

const KEYS: Record<AccountMail, { subject: string; body: string }> = {
  deleted: {
    subject: "account.email.deleted.subject",
    body: "account.email.deleted.body",
  },
  exportReady: {
    subject: "account.email.exportReady.subject",
    body: "account.email.exportReady.body",
  },
};

const catalog = new JsonPushCatalog({ en: account });

export class AccountMailError extends Error {
  readonly code = "account.mail_message_missing";
  constructor() {
    super("account mail message missing");
    this.name = "AccountMailError";
  }
}

export async function sendAccountMail(
  mailer: Mailer,
  template: AccountMail,
  to: string,
  locale: string,
): Promise<void> {
  const language = locale.split("-")[0]!.toLowerCase();
  const use = catalog.locales.includes(language) ? language : "en";
  const subject = catalog.format(use, KEYS[template].subject, {}, {});
  const text = catalog.format(use, KEYS[template].body, {}, {});
  if (subject === undefined || text === undefined) throw new AccountMailError();
  await mailer.send({ to, subject, text });
}
