// What every admin command shares: the process dependencies, the server URL
// and token, and the mapping of failures to exit codes.
import {
  AdminApiError,
  AdminClient,
  assertSecureUrl,
} from "./unlock/client.ts";

export interface CliDeps {
  env(name: string): string | undefined;
  readFile(path: string): Promise<Uint8Array>;
  fetch?: typeof fetch;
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

/** A client for the chosen server, or `null` after printing what is missing. */
export function clientFor(
  deps: CliDeps,
  values: ServerOptions,
): AdminClient | null {
  const token = deps.env("JETLAG_ADMIN_TOKEN");
  if (token === undefined || token === "") {
    deps.err("error: set JETLAG_ADMIN_TOKEN");
    return null;
  }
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
  return new AdminClient({
    baseUrl: url,
    token,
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
