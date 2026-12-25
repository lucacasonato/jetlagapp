import { assertEquals, assertRejects } from "@std/assert";
import { apiBearer, CiAuthError, gateBearer, hasCredentials } from "./oidc.ts";

const ENV: Record<string, string> = {
  ACTIONS_ID_TOKEN_REQUEST_URL: "https://actions.example/token?api-version=2",
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: "request-secret",
  CI_OIDC_AUDIENCE: "jetlag-ci",
};
const env = (over: Record<string, string> = {}) => {
  const all = { ...ENV, ...over };
  return (name: string) => all[name];
};

Deno.test("a bearer that exists is used as it is", async () => {
  const fetch = () => Promise.reject(new Error("no network"));
  assertEquals(
    await apiBearer({
      url: "https://api.example",
      env: env({ API_BEARER: "given" }),
      fetch,
    }),
    "given",
  );
});

Deno.test("the OIDC token is requested for the audience and traded at the api", async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    return Promise.resolve(
      url.startsWith("https://actions.example")
        ? Response.json({ value: "the-oidc-jwt" })
        : Response.json({
          accessToken: "jlci.cred",
          accessExpiresAt: "2026-12-24T10:45:00.000Z",
          scope: "deploy",
        }),
    );
  };
  const bearer = await apiBearer({
    url: "https://api.example/",
    env: env(),
    fetch,
  });
  assertEquals(bearer, "jlci.cred");
  const [request, exchange] = calls;
  assertEquals(
    request!.url,
    "https://actions.example/token?api-version=2&audience=jetlag-ci",
  );
  assertEquals(
    (request!.init?.headers as Record<string, string>)["authorization"],
    "Bearer request-secret",
  );
  assertEquals(exchange!.url, "https://api.example/v1/auth/admin/ci/token");
  assertEquals(JSON.parse(exchange!.init!.body as string), {
    idToken: "the-oidc-jwt",
  });
});

Deno.test("each failure says what to check, and never prints a token", async () => {
  const fail = (status: number, body: unknown) => () =>
    Promise.resolve(Response.json(body, { status }));
  await assertRejects(
    () => apiBearer({ url: "https://api.example", env: () => undefined }),
    CiAuthError,
    "id-token: write",
  );
  await assertRejects(
    () =>
      apiBearer({
        url: "https://api.example",
        env: env({ CI_OIDC_AUDIENCE: "" }),
      }),
    CiAuthError,
    "CI_OIDC_AUDIENCE",
  );
  await assertRejects(
    () =>
      apiBearer({
        url: "https://api.example",
        env: env(),
        fetch: fail(403, {}),
      }),
    CiAuthError,
    "GitHub did not issue",
  );
  let calls = 0;
  const refused: typeof fetch = () =>
    Promise.resolve(
      ++calls === 1
        ? Response.json({ value: "secret-jwt" })
        : Response.json({ code: "auth.ci_token_invalid" }, { status: 401 }),
    );
  const error = await assertRejects(
    () => apiBearer({ url: "https://api.example", env: env(), fetch: refused }),
    CiAuthError,
    "auth.ci_token_invalid",
  );
  assertEquals(error.message.includes("secret-jwt"), false);
});

Deno.test("hasCredentials looks for a bearer or a GitHub token request", () => {
  assertEquals(hasCredentials(() => undefined), false);
  assertEquals(hasCredentials(env()), true);
  assertEquals(
    hasCredentials((n) => n === "API_BEARER" ? "x" : undefined),
    true,
  );
});

// An api from before SEC-07 answers 404 to the exchange.
const oldApi: typeof fetch = (input) =>
  Promise.resolve(
    String(input).startsWith("https://actions.example")
      ? Response.json({ value: "jwt" })
      : Response.json({ code: "route.not_found" }, { status: 404 }),
  );

Deno.test("a 404 from the exchange fails the gate unless the cutover flag is set", async () => {
  const error = await assertRejects(
    () => gateBearer({ url: "https://api.example", env: env(), fetch: oldApi }),
    CiAuthError,
    "404",
  );
  assertEquals(error.status, 404);
  await assertRejects(
    () =>
      gateBearer({
        url: "https://api.example",
        env: env(),
        fetch: oldApi,
        allowPreOidcApi: false,
      }),
    CiAuthError,
  );
  assertEquals(
    await gateBearer({
      url: "https://api.example",
      env: env(),
      fetch: oldApi,
      allowPreOidcApi: true,
    }),
    "pre-oidc",
  );
});

Deno.test("the cutover flag excuses nothing but a missing route", async () => {
  const refused: typeof fetch = (input) =>
    Promise.resolve(
      String(input).startsWith("https://actions.example")
        ? Response.json({ value: "jwt" })
        : Response.json({ code: "auth.ci_token_invalid" }, { status: 401 }),
    );
  await assertRejects(
    () =>
      gateBearer({
        url: "https://api.example",
        env: env(),
        fetch: refused,
        allowPreOidcApi: true,
      }),
    CiAuthError,
    "401",
  );
});
