// Where a bot reads its sign-in code. On the local stack the api sends mail to
// Mailpit; the in-process stack keeps it in memory.
import { MailpitClient } from "../../e2e/src/mailpit.ts";

export interface Inbox {
  /** The six-digit code of the newest mail to `address` that is not in `ignore`. */
  codeFor(address: string, ignore?: ReadonlySet<string>): Promise<string>;
  /** Ids of the mail to `address` now, to ignore later. */
  known(address: string): Promise<Set<string>>;
}

export function mailpitInbox(
  url: string,
  fetchFn: typeof fetch = fetch,
): Inbox {
  const client = new MailpitClient(url, fetchFn);
  return {
    codeFor: async (address, ignore) =>
      (await client.waitForCode(address, {
        ...(ignore === undefined ? {} : { ignore }),
      })).code,
    known: (address) => client.knownIds(address),
  };
}

/** What the in-process mailer keeps. */
export interface SentMessage {
  id: string;
  to: string;
  text: string;
}

const CODE = /\b(\d{6})\b/;

export function memoryInbox(sent: () => readonly SentMessage[]): Inbox {
  return {
    codeFor: async (address, ignore) => {
      const deadline = performance.now() + 5_000;
      for (;;) {
        for (const mail of [...sent()].reverse()) {
          if (mail.to !== address || ignore?.has(mail.id)) continue;
          const code = CODE.exec(mail.text)?.[1];
          if (code !== undefined) return code;
        }
        if (performance.now() > deadline) {
          throw new Error(`no sign-in mail to ${address}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    known: (address) =>
      Promise.resolve(
        new Set(sent().filter((m) => m.to === address).map((m) => m.id)),
      ),
  };
}
