// The dev stand-in for GitHub's OIDC issuer: the local stack's default config
// trusts it, and tokens from its GitHub-shaped token endpoint trade for CI
// credentials.
import { assertEquals } from "@std/assert";
import { FakeClock } from "@jetlag/time";
import { CiAuth, CiError } from "../auth/ci.ts";
import { DEV_CI_AUDIENCE, parseConfig } from "../config.ts";
import { openStorage } from "../db/open.ts";
import { DevCiIssuer } from "./ci-dev.ts";

const BASE = "http://localhost:8444";

async function setup() {
  const clock = new FakeClock(Temporal.Instant.from("2026-12-24T10:00:00Z"));
  const issuer = await DevCiIssuer.create({ clock, baseUrl: BASE });
  const config = parseConfig({ APP_ENV: "local" }).ciOidc!;
  const ci = new CiAuth({
    db: openStorage(":memory:").main,
    clock,
    config,
    // The issuer answers in process: no socket.
    fetch: async (url) =>
      await issuer.handler(new Request(url)) ?? new Response(null, {
        status: 404,
      }),
  });
  const token = async (query: string) => {
    const response = await issuer.handler(
      new Request(`${BASE}/github/token?${query}`),
    );
    return { response: response! };
  };
  return { issuer, ci, token };
}

Deno.test("the local stack trusts the dev issuer for both scopes", async () => {
  const { ci, token } = await setup();
  for (const scope of ["deploy", "release"] as const) {
    const { response } = await token(
      `grant=${scope}&audience=${DEV_CI_AUDIENCE}`,
    );
    assertEquals(response.status, 200);
    const { value } = await response.json() as { value: string };
    const issued = await ci.exchange(value);
    assertEquals(issued.scope, scope);
    assertEquals((await ci.authenticate(issued.accessToken))?.scope, scope);
  }
});

Deno.test("the dev issuer's token needs the audience and a grant", async () => {
  const { ci, token } = await setup();
  assertEquals((await token("audience=x")).response.status, 400);
  assertEquals((await token("grant=unlock")).response.status, 400);
  const { response } = await token("grant=deploy&audience=elsewhere");
  const { value } = await response.json() as { value: string };
  try {
    await ci.exchange(value);
    throw new Error("the token should have been refused");
  } catch (error) {
    assertEquals(error instanceof CiError && error.code, "invalid");
  }
});
