// `deno task admin login` and `logout` (05 §5.4). The CLI asks the server for
// a device code, shows the short user code, and polls. An admin approves the
// code in the app or on the web, signed in with a fresh passkey or email code.
// The CLI then gets an admin session of a few hours. Neither the device code
// nor the token is ever printed.
import { AdminApiError, type AdminClient } from "../unlock/client.ts";
import type { TokenStore } from "./store.ts";

export interface LoginDeps {
  tokens: TokenStore;
  now(): Temporal.Instant;
  sleep(ms: number): Promise<void>;
  out(line: string): void;
  err(line: string): void;
}

/** The screen of the app and the web app that approves a code. */
export const APPROVE_PATH = "/profile/admin";

const SLOW_DOWN_STEP = Temporal.Duration.from({ seconds: 5 });

const WHERE: Record<"keychain" | "file", string> = {
  keychain: "the OS keychain",
  file: "~/.config/jetlag-admin/credentials.json (readable by you only)",
};

export async function login(
  deps: LoginDeps,
  client: AdminClient,
  server: string,
): Promise<number> {
  const start = await client.deviceStart();
  deps.out("Approve this code as an admin, in the JetLag app or on the web,");
  deps.out(`under Profile > Admin sign-in (${APPROVE_PATH}):`);
  deps.out("");
  deps.out(`  ${start.userCode}`);
  deps.out("");
  deps.out(
    "Approving needs a passkey or email code from the last 5 minutes. " +
      "Waiting for approval ...",
  );

  let interval = start.interval;
  for (;;) {
    if (Temporal.Instant.compare(deps.now(), start.expiresAt) >= 0) {
      deps.err("error: the code expired. Run login again.");
      return 1;
    }
    await deps.sleep(interval.total("milliseconds"));
    try {
      const granted = await client.deviceToken(start.deviceCode);
      const where = await deps.tokens.set(server, {
        accessToken: granted.accessToken,
        accessExpiresAt: granted.accessExpiresAt.toString(),
        scopes: granted.scopes,
      });
      deps.out(
        `signed in with scopes ${
          granted.scopes.join(", ")
        }. The session ends ` +
          `at ${granted.accessExpiresAt}.`,
      );
      deps.out(
        `kept in ${WHERE[where]}. Remove it with: deno task admin logout`,
      );
      return 0;
    } catch (error) {
      if (!(error instanceof AdminApiError)) throw error;
      if (error.code === "auth.device_pending") continue;
      if (error.code === "auth.device_slow_down") {
        interval = interval.add(SLOW_DOWN_STEP);
        continue;
      }
      if (error.code === "auth.device_expired") {
        deps.err("error: the code expired or the admin was switched off.");
        return 1;
      }
      throw error;
    }
  }
}

/**
 * Ends the session on the server and removes it from this machine. If the
 * server cannot be reached the local copy is removed anyway: the session then
 * ends by itself after a few hours.
 */
export async function logout(
  deps: LoginDeps,
  server: string,
  clientFor: (token: string) => AdminClient,
): Promise<number> {
  const stored = await deps.tokens.get(server);
  if (stored === null) {
    deps.out("not signed in");
    return 0;
  }
  let ended = true;
  try {
    await clientFor(stored.accessToken).logout();
  } catch (error) {
    // 401: the session was already over. Anything else: could not tell.
    if (!(error instanceof AdminApiError && error.status === 401)) {
      ended = false;
    }
  }
  await deps.tokens.delete(server);
  deps.out(
    ended
      ? "signed out"
      : "signed out here. The server could not be reached, so the session " +
        "ends on its own within a few hours.",
  );
  return 0;
}
