// A stand-in for GitHub's OIDC issuer on the local stack (SEC-07), so the
// deploy gate and the release tools run against a local api without GitHub.
// It signs tokens for the dev grants (`DEV_CI_GRANTS`) with a key made at
// start. The api trusts it only with `APP_ENV=local|test`.
//
//   GET /github/jwks
//   GET /github/token?grant=deploy|release&audience=<aud>
//       the shape of GitHub's `ACTIONS_ID_TOKEN_REQUEST_URL`: `{ value: <jwt> }`
import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import type { Clock } from "@jetlag/time";
import { CI_SCOPES, type CiScope } from "@jetlag/api";
import { DEV_CI_AUDIENCE, DEV_CI_GRANTS } from "../config.ts";

const TOKEN_TTL_SECONDS = 600;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export class DevCiIssuer {
  readonly issuer: string;
  readonly #clock: Clock;
  readonly #kid: string;
  readonly #privateKey: CryptoKey;
  readonly #jwk: JWK;
  #runs = 0;

  private constructor(
    clock: Clock,
    baseUrl: string,
    key: { kid: string; privateKey: CryptoKey; jwk: JWK },
  ) {
    this.#clock = clock;
    this.issuer = `${baseUrl.replace(/\/+$/, "")}/github`;
    this.#kid = key.kid;
    this.#privateKey = key.privateKey;
    this.#jwk = key.jwk;
  }

  static async create(
    options: { clock: Clock; baseUrl: string },
  ): Promise<DevCiIssuer> {
    const { publicKey, privateKey } = await generateKeyPair("RS256", {
      extractable: true,
    });
    const kid = "dev-ci";
    const jwk = {
      ...await exportJWK(publicKey),
      kid,
      alg: "RS256",
      use: "sig",
    };
    return new DevCiIssuer(options.clock, options.baseUrl, {
      kid,
      privateKey: privateKey as CryptoKey,
      jwk,
    });
  }

  /** A token for a run of the dev grant of `scope`. */
  async token(scope: CiScope, audience = DEV_CI_AUDIENCE): Promise<string> {
    const grant = DEV_CI_GRANTS.find((g) => g.scope === scope)!;
    const pattern = grant.refs[0]!;
    const ref = pattern.endsWith("*") ? `${pattern.slice(0, -1)}dev` : pattern;
    const now = Math.floor(this.#clock.now().epochMilliseconds / 1000);
    const run = ++this.#runs;
    return await new SignJWT({
      jti: crypto.randomUUID(),
      sub: `repo:${grant.repository}:environment:${grant.environment}`,
      repository: grant.repository,
      repository_id: "1",
      environment: grant.environment,
      ref,
      job_workflow_ref: `${grant.repository}/${grant.workflow}@${ref}`,
      run_id: `dev-${now}-${run}`,
    })
      .setProtectedHeader({ alg: "RS256", kid: this.#kid })
      .setIssuer(this.issuer)
      .setAudience(audience)
      .setIssuedAt(now)
      .setNotBefore(now)
      .setExpirationTime(now + TOKEN_TTL_SECONDS)
      .sign(this.#privateKey);
  }

  /** Answers `/github/...`, or `null` for any other path. */
  async handler(request: Request): Promise<Response | null> {
    const url = new URL(request.url);
    if (url.pathname === "/github/jwks" && request.method === "GET") {
      return json({ keys: [this.#jwk] });
    }
    if (url.pathname === "/github/token" && request.method === "GET") {
      const grant = url.searchParams.get("grant");
      if (!(CI_SCOPES as readonly string[]).includes(grant ?? "")) {
        return json({ error: "grant must be deploy or release" }, 400);
      }
      const audience = url.searchParams.get("audience") ?? undefined;
      return json({ value: await this.token(grant as CiScope, audience) });
    }
    return url.pathname.startsWith("/github/")
      ? json({ error: "not_found" }, 404)
      : null;
  }
}
