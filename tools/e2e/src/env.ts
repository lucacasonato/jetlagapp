// Where the stack under test is. `pnpm e2e:*` sets these for the suites it
// starts; the defaults are those of a plain `pnpm dev:stack`, so a suite can
// also run against a stack that is already up.
import process from "node:process";

export interface E2eEnv {
  /** Base URL of the api, with its mkcert certificate. */
  apiUrl: string;
  mailpitUrl: string;
  /** The web app (`apps/web`) the runner serves from its build. */
  webUrl: string;
  /** Where a suite leaves files worth keeping (screenshots, videos, dumps). */
  artifactsDir: string;
}

/**
 * The token that exempts a run from the api's rate limits
 * (`E2E_RATE_LIMIT_BYPASS`, local and test stacks only). The runner starts the
 * stack with it, and the web server it starts (`apps/web/scripts/serve.ts`)
 * adds it to every api request it forwards: the pages' and the harness's. So
 * specs sign in and load pages as often as they need without moving the sim
 * clock. Not a secret: no deployed api accepts it.
 *
 * A spec about the limits themselves sends `off` in the header (`OFF`, as
 * extra HTTP headers of its context): the server keeps a value a request
 * already has, and the api counts a request whose token does not match.
 */
export const RATE_LIMIT_BYPASS = {
  header: "x-e2e-rate-limit-bypass",
  token: "jetlag-e2e-rate-limit-bypass-local-only",
  off: { "x-e2e-rate-limit-bypass": "off" },
} as const;

export function e2eEnv(): E2eEnv {
  return {
    apiUrl: process.env["E2E_API_URL"] ?? "https://localhost:8443",
    mailpitUrl: process.env["E2E_MAILPIT_URL"] ?? "http://localhost:8025",
    webUrl: process.env["E2E_WEB_URL"] ?? "https://localhost:4173",
    artifactsDir: process.env["E2E_ARTIFACTS_DIR"] ?? ".local/e2e-artifacts",
  };
}

/** `fetch` that fails with the status and the start of the body. */
export type Fetch = typeof fetch;

export async function expectOk(
  response: Response,
  what: string,
): Promise<Response> {
  if (!response.ok) {
    const body = (await response.text()).slice(0, 300);
    throw new Error(`${what} failed: ${response.status} ${body}`);
  }
  return response;
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Polls `check` until it returns a value, or throws after `timeoutMs`. */
export async function poll<T>(
  what: string,
  check: () => Promise<T | undefined>,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const intervalMs = options.intervalMs ?? 250;
  const started = performance.now();
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (performance.now() - started > timeoutMs) {
      throw new Error(`${what}: nothing after ${timeoutMs} ms`);
    }
    await sleep(intervalMs);
  }
}
