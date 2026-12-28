// Signing out from the profile screens (03 §2.5, P2). The api call and the
// local session end in `http.signOut`; the profile copy is dropped by the
// account's own listener. Then the person goes to Welcome. The caller makes
// that a full page load, so nothing of the account stays in memory.
import type { App } from "./app.ts";

let leaving = false;

/**
 * True once a sign-out on purpose has started: the page is then left by a full
 * load. The session ends on the way, and that must not start a second way to
 * Welcome (`leaveWhenSessionEnds`): it would race the full load.
 */
export function signingOut(): boolean {
  return leaving;
}

export async function signOutAndLeave(
  app: Pick<App, "http" | "account">,
  go: (path: string) => unknown,
): Promise<void> {
  leaving = true;
  try {
    await app.http.signOut();
  } catch (error) {
    leaving = false;
    throw error;
  }
  app.account.clear();
  await go("/welcome");
}
