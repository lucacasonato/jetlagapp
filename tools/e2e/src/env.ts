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
