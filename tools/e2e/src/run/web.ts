// Builds the web app and serves the build for the browser suites (05 §17.6).
// It serves the same files the Railway Website will, through
// `apps/web/scripts/serve.ts`, which also forwards the api paths to the stack.
// `E2E_WEB_BUILD=skip` reuses an existing `apps/web/build/`.
import { portsFor, ROOT, TLS } from "../../../dev-stack/src/config.ts";
import { RATE_LIMIT_BYPASS } from "../env.ts";

export interface WebApp {
  url: string;
  stop(): Promise<void>;
}

async function run(
  command: string,
  args: string[],
  env: Record<string, string>,
): Promise<void> {
  const result = await new Deno.Command(command, {
    args,
    cwd: ROOT,
    env,
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).output();
  if (!result.success) {
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${result.code})`,
    );
  }
}

export async function startWebApp(
  options: {
    offset: number;
    apiUrl: string;
    fetch: typeof fetch;
  },
): Promise<WebApp> {
  const ports = portsFor(options.offset);
  if (Deno.env.get("E2E_WEB_BUILD") !== "skip") {
    await run("pnpm", ["--filter", "@jetlag/web", "run", "build"], {
      // The CSP allows the stack's bucket endpoint, as production allows its own.
      JETLAG_BUCKET_ORIGINS: `https://localhost:${ports.s3}`,
      JETLAG_BUNDLE_ID: "e2e",
      // A local build: it has the test tools (the simulated location).
      JETLAG_APP_ENV: "local",
      // Apple and Google sign-in go through the stack's dev issuer (05 §17.4).
      // By address, not `localhost`: the app sends HSTS for `localhost`, and
      // WebKit then upgrades the issuer's plain http to https, which fails.
      JETLAG_DEV_IDP_URL: `http://127.0.0.1:${ports.devIdp}`,
    });
  }
  const url = `https://localhost:${ports.webPreview}`;
  const child = new Deno.Command("node", {
    args: ["apps/web/scripts/serve.ts"],
    cwd: ROOT,
    env: {
      JETLAG_PORT_OFFSET: String(options.offset),
      JETLAG_API_URL: options.apiUrl,
      // Page loads and the harness's sign-ins skip the api's rate limits.
      JETLAG_E2E_RATE_LIMIT_BYPASS: RATE_LIMIT_BYPASS.token,
      NODE_EXTRA_CA_CERTS: TLS.ca,
    },
    stdin: "null",
    stdout: "inherit",
    stderr: "inherit",
  }).spawn();

  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      child.kill("SIGTERM");
    } catch {
      // Already gone.
    }
    await child.status.catch(() => {});
  };

  // Ready when the fallback page answers.
  const deadline = performance.now() + 30_000;
  for (;;) {
    try {
      const response = await options.fetch(`${url}/config.json`);
      await response.body?.cancel();
      if (response.ok) break;
    } catch {
      // Not listening yet.
    }
    if (performance.now() > deadline) {
      await stop();
      throw new Error(`The web app did not answer on ${url}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { url, stop };
}
