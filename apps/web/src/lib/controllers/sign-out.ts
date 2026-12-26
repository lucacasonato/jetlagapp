// Signing out from the profile screens (03 §2.5, P2). The api call and the
// local session end in `http.signOut`; the profile copy is dropped by the
// account's own listener. Then the person goes to Welcome. The caller makes
// that a full page load, so nothing of the account stays in memory.
import type { App } from "./app.ts";

export async function signOutAndLeave(
  app: Pick<App, "http" | "account">,
  go: (path: string) => unknown,
): Promise<void> {
  await app.http.signOut();
  app.account.clear();
  await go("/welcome");
}
