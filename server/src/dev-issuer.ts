// Runs the dev OIDC issuer (05 §17.4): `deno run --allow-net --allow-env
// server/src/dev-issuer.ts`. `tools/dev-stack` starts it next to the api.
// It refuses to run with `APP_ENV` other than `local` or `test`.
//
// It serves the Apple and Google fixtures, and under `/github` a stand-in for
// the GitHub Actions OIDC issuer that the deploy gate and release tools use.
import { type Clock, systemClock } from "@jetlag/time";
import { DevCiIssuer } from "./drivers/ci-dev.ts";
import { DEFAULT_DEV_ISSUER_URL, DevIssuer } from "./drivers/identity-dev.ts";

/**
 * The api's sim clock (`CLOCK=sim`, 05 §17.4), read from its dev route. The
 * api checks tokens against that clock, which the e2e suites move far from the
 * system time, so a token signed with the system clock can already be expired
 * for it. The sim clock only moves when a test moves it, so the reading taken
 * before a request is the time for all of that request.
 */
class ApiClock implements Clock {
  #at = Temporal.Now.instant();
  readonly #url: string;

  constructor(apiUrl: string) {
    this.#url = `${apiUrl.replace(/\/+$/, "")}/internal/dev/clock`;
  }

  now(): Temporal.Instant {
    return this.#at;
  }

  /**
   * Reads the api's clock. The issuer starts before the api, and its readiness
   * check comes first, so a failure is logged and the last reading stays.
   */
  async sync(): Promise<void> {
    try {
      const response = await fetch(this.#url);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`the api's clock answered ${response.status}`);
      }
      const { now } = await response.json() as { now: string };
      this.#at = Temporal.Instant.from(now);
    } catch (error) {
      console.error(`dev issuer: could not read the api's clock: ${error}`);
    }
  }
}

if (import.meta.main) {
  const appEnv = Deno.env.get("APP_ENV");
  if (appEnv !== "local" && appEnv !== "test") {
    console.error("The dev issuer runs only with APP_ENV=local or test.");
    Deno.exit(1);
  }
  const baseUrl = Deno.env.get("DEV_IDP_URL") ?? DEFAULT_DEV_ISSUER_URL;
  // With `DEV_IDP_CLOCK_URL` (the api, which runs `CLOCK=sim`) the tokens are
  // dated by the api's clock, not the system's.
  const apiUrl = Deno.env.get("DEV_IDP_CLOCK_URL");
  const apiClock = apiUrl === undefined ? undefined : new ApiClock(apiUrl);
  const clock = apiClock ?? systemClock;
  const issuer = await DevIssuer.create({ clock, baseUrl });
  const ci = await DevCiIssuer.create({ clock, baseUrl });
  const { port } = new URL(baseUrl);
  Deno.serve(
    {
      hostname: "127.0.0.1",
      port: Number(port === "" ? 80 : port),
      onListen: ({ port }) => console.log(`dev issuer on ${baseUrl} (${port})`),
    },
    async (request) => {
      await apiClock?.sync();
      return await ci.handler(request) ?? await issuer.handler(request);
    },
  );
}
