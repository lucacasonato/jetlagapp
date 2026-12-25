// How CI proves itself to the api (SEC-07). A workflow with
// `permissions: id-token: write` asks GitHub for an OIDC token with the api's
// audience and trades it at `POST /v1/auth/admin/ci/token` for a credential
// that holds one scope (`deploy` or `release`, decided by the workflow and
// environment) for 45 minutes. No secret is stored in GitHub.
//
// `API_BEARER` skips all of this: it is a bearer that already exists, such as
// the access token of an admin CLI session or a credential from the dev stack.
//
// No dependencies: it runs in a bare CI job.

export class CiAuthError extends Error {
  /** The api's status, when it answered the exchange. */
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "CiAuthError";
    this.status = status;
  }
}

export interface BearerOptions {
  /** Base URL of the api, such as `https://api-staging.example.com`. */
  url: string;
  /** The `aud` that the api expects (`CI_OIDC_AUDIENCE` on the api). */
  audience?: string | undefined;
  /** Defaults to `Deno.env.get`. */
  env?: (name: string) => string | undefined;
  fetch?: typeof fetch;
}

/** Whether the environment can produce a bearer at all. */
export function hasCredentials(
  env: (name: string) => string | undefined = (name) => Deno.env.get(name),
): boolean {
  return env("API_BEARER") !== undefined ||
    (env("ACTIONS_ID_TOKEN_REQUEST_URL") !== undefined &&
      env("ACTIONS_ID_TOKEN_REQUEST_TOKEN") !== undefined);
}

/** The bearer to call the api with. Throws `CiAuthError` if there is none. */
export async function apiBearer(options: BearerOptions): Promise<string> {
  const env = options.env ?? ((name: string) => Deno.env.get(name));
  const call = options.fetch ?? fetch;
  const given = env("API_BEARER");
  if (given !== undefined && given !== "") return given;

  const requestUrl = env("ACTIONS_ID_TOKEN_REQUEST_URL");
  const requestToken = env("ACTIONS_ID_TOKEN_REQUEST_TOKEN");
  if (requestUrl === undefined || requestToken === undefined) {
    throw new CiAuthError(
      "no credentials: run in a GitHub Actions job with `permissions: id-token: write`, or set API_BEARER",
    );
  }
  const audience = options.audience ?? env("CI_OIDC_AUDIENCE");
  if (audience === undefined || audience === "") {
    throw new CiAuthError("CI_OIDC_AUDIENCE is not set");
  }

  // GitHub's request URL has a query already. The dev issuer's has one too.
  const tokenUrl = new URL(requestUrl);
  tokenUrl.searchParams.set("audience", audience);
  const issued = await call(tokenUrl, {
    headers: { authorization: `Bearer ${requestToken}` },
  });
  if (!issued.ok) {
    await issued.body?.cancel();
    throw new CiAuthError(
      `GitHub did not issue an OIDC token (${issued.status}): does the job have permissions: id-token: write?`,
    );
  }
  const { value } = await issued.json() as { value?: unknown };
  if (typeof value !== "string" || value === "") {
    throw new CiAuthError("GitHub's answer has no OIDC token");
  }

  const traded = await call(
    `${options.url.replace(/\/+$/, "")}/v1/auth/admin/ci/token`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: value }),
    },
  );
  if (!traded.ok) {
    const body = await traded.json().catch(() => null) as
      | { code?: unknown }
      | null;
    throw new CiAuthError(
      `the api refused the OIDC token (${traded.status}${
        typeof body?.code === "string" ? ` ${body.code}` : ""
      }): check the grants (CI_OIDC_GRANTS) against this workflow, environment and ref`,
      traded.status,
    );
  }
  const { accessToken } = await traded.json() as { accessToken?: unknown };
  if (typeof accessToken !== "string" || accessToken === "") {
    throw new CiAuthError("the api's answer has no credential");
  }
  // GitHub hides what it has been told is secret.
  if (env("GITHUB_ACTIONS") === "true") {
    console.log(`::add-mask::${accessToken}`);
  }
  return accessToken;
}

/**
 * The bearer for the deploy gate, or `"pre-oidc"` when the api has no exchange
 * route (404) and `allowPreOidcApi` is set. Without the flag a 404 fails the
 * gate like any other refusal. The flag is for the one deploy that brings the
 * route to an api that predates it (docs/ci-auth.md), never a standing setting.
 */
export async function gateBearer(
  options: BearerOptions & { allowPreOidcApi?: boolean },
): Promise<string | "pre-oidc"> {
  try {
    return await apiBearer(options);
  } catch (error) {
    if (
      options.allowPreOidcApi === true && error instanceof CiAuthError &&
      error.status === 404
    ) {
      return "pre-oidc";
    }
    throw error;
  }
}
