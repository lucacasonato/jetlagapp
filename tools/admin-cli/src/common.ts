// What every admin command shares: the process dependencies, the server URL
// and token, and the mapping of failures to exit codes.
import type { TokenStore } from "./auth/store.ts";
import {
  AdminApiError,
  AdminClient,
  assertSecureUrl,
} from "./unlock/client.ts";

export interface CliDeps {
  env(name: string): string | undefined;
  readFile(path: string): Promise<Uint8Array>;
  fetch?: typeof fetch;
  /** Where the admin session is kept (keychain or a private file). */
  tokens: TokenStore;
  now(): Temporal.Instant;
  sleep(ms: number): Promise<void>;
  out(line: string): void;
  err(line: string): void;
}

export interface ServerOptions {
  env?: string | undefined;
  url?: string | undefined;
}

export function serverUrl(
  deps: CliDeps,
  values: ServerOptions,
): string | null {
  if (values.url !== undefined) return values.url;
  const env = values.env ?? "local";
  if (env === "local") return "https://localhost:8443";
  return deps.env(
    `JETLAG_ADMIN_URL_${env.toUpperCase().replace(/\W/g, "_")}`,
  ) ??
    null;
}

/** The server of `--url` or `--env`, or `null` after an error message. */
export function serverOf(deps: CliDeps, values: ServerOptions): string | null {
  const url = serverUrl(deps, values);
  if (url === null) {
    deps.err(
      `error: no server URL. Pass --url, or set JETLAG_ADMIN_URL_${
        (values.env ?? "").toUpperCase()
      }`,
    );
    return null;
  }
  assertSecureUrl(url);
  return url;
}

/**
 * A client for the chosen server with the stored admin session, or `null`
 * after printing what is missing.
 */
export async function clientFor(
  deps: CliDeps,
  values: ServerOptions,
): Promise<AdminClient | null> {
  const url = serverOf(deps, values);
  if (url === null) return null;
  const stored = await deps.tokens.get(url);
  const hint = `run: deno task admin login --env ${values.env ?? "local"}`;
  if (stored === null) {
    deps.err(`error: not signed in. ${hint}`);
    return null;
  }
  if (
    Temporal.Instant.compare(
      Temporal.Instant.from(stored.accessExpiresAt),
      deps.now(),
    ) <= 0
  ) {
    deps.err(`error: the session has ended. ${hint}`);
    return null;
  }
  return new AdminClient({
    baseUrl: url,
    token: stored.accessToken,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
  });
}

/**
 * Prints a failure that a command can expect and returns the exit code. Returns
 * `undefined` for anything else, which the caller rethrows.
 */
export function reportFailure(
  deps: CliDeps,
  error: unknown,
): number | undefined {
  if (error instanceof AdminApiError) {
    const params = Object.entries(error.params).map(([k, v]) => `${k}=${v}`)
      .join(" ");
    deps.err(
      `error: ${error.code} (HTTP ${error.status})${
        params === "" ? "" : ` ${params}`
      }`,
    );
    if (error.code === "auth.unauthenticated") {
      deps.err("the session has ended. Sign in again: deno task admin login");
    }
    return 1;
  }
  if (error instanceof Error && error.message === "url.insecure") {
    deps.err("error: the server URL must be https");
    return 1;
  }
  if (error instanceof Deno.errors.NotFound) {
    deps.err("error: file not found");
    return 1;
  }
  if (error instanceof TypeError) {
    // Invalid UTF-8 and failed connections both land here. The message of a
    // fetch failure can hold the URL, which is fine, but never the body.
    deps.err(`error: ${error.message}`);
    return 1;
  }
  return undefined;
}
