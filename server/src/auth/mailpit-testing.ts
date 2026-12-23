// A minimal Mailpit client for tests (05 §17.2): the SMTP sink takes the mail,
// its HTTP API lists it. The local stack runs Mailpit on 1025 (SMTP) and 8025
// (HTTP). TODO(PLAT-12): use the shared client in `tools/e2e` once it exists.

export const MAILPIT_SMTP = { host: "127.0.0.1", port: 1025 } as const;
export const MAILPIT_URL = "http://127.0.0.1:8025";

/** Whether a Mailpit answers. Tests that need it skip themselves otherwise. */
export async function mailpitAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${MAILPIT_URL}/livez`, {
      signal: AbortSignal.timeout(1000),
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}

export interface MailpitMessage {
  id: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

export async function clearMailpit(): Promise<void> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/messages`, {
    method: "DELETE",
  });
  await res.body?.cancel();
}

/** Waits for a message to `address` and returns it with its bodies. */
export async function waitForMail(
  address: string,
  options: { timeout?: Temporal.Duration } = {},
): Promise<MailpitMessage> {
  const deadline = performance.now() +
    (options.timeout ?? Temporal.Duration.from({ seconds: 5 }))
      .total("milliseconds");
  while (performance.now() < deadline) {
    const list = await (await fetch(`${MAILPIT_URL}/api/v1/messages`))
      .json() as {
        messages: {
          ID: string;
          Subject: string;
          To: { Address: string }[];
        }[];
      };
    const found = list.messages.find((m) =>
      m.To.some((t) => t.Address === address)
    );
    if (found !== undefined) {
      const full = await (await fetch(
        `${MAILPIT_URL}/api/v1/message/${found.ID}`,
      )).json() as { Text: string; HTML: string };
      return {
        id: found.ID,
        to: found.To.map((t) => t.Address),
        subject: found.Subject,
        text: full.Text,
        html: full.HTML,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`no mail for ${address} in Mailpit`);
}
