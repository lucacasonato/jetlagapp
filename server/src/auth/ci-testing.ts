// Test helpers for CI credentials (SEC-07): a stand-in for GitHub's OIDC
// issuer with a local key, so no test touches the network, and the grants of
// two workflows.
import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import type { CiScope } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { CiGrant, CiOidcConfig } from "../config.ts";
import { GITHUB_OIDC_ISSUER, GITHUB_OIDC_JWKS } from "../config.ts";
import type { DatabaseSync } from "node:sqlite";
import type { Logger } from "../log.ts";
import { CiAuth } from "./ci.ts";

export const TEST_REPOSITORY = "owner/jetlag";

export const TEST_GRANTS: readonly CiGrant[] = [
  {
    scope: "deploy",
    repository: TEST_REPOSITORY,
    workflow: ".github/workflows/staging-deploy-gate.yml",
    environment: "staging-deploy",
    refs: ["refs/heads/main"],
  },
  {
    scope: "release",
    repository: TEST_REPOSITORY,
    repositoryId: "1234",
    workflow: ".github/workflows/web-release.yml",
    environment: "web-release",
    refs: ["refs/tags/web-v*"],
  },
];

export const TEST_CI_CONFIG: CiOidcConfig = {
  issuer: GITHUB_OIDC_ISSUER,
  jwksUri: GITHUB_OIDC_JWKS,
  audience: "jetlag-test-ci",
  grants: TEST_GRANTS,
};

let runCounter = 0;

/** The claims of a token that GitHub would sign for a run of the grant's workflow. */
export function runClaims(
  scope: CiScope,
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  const grant = TEST_GRANTS.find((g) => g.scope === scope)!;
  const ref = scope === "deploy" ? "refs/heads/main" : "refs/tags/web-v1.2.3";
  const run = ++runCounter;
  return {
    jti: `jti-${run}-${crypto.randomUUID()}`,
    sub: `repo:${grant.repository}:environment:${grant.environment}`,
    repository: grant.repository,
    repository_id: "1234",
    environment: grant.environment,
    ref,
    job_workflow_ref: `${grant.repository}/${grant.workflow}@${ref}`,
    run_id: String(1000 + run),
    ...over,
  };
}

interface SigningKey {
  kid: string;
  privateKey: CryptoKey;
  jwk: JWK;
}

/** A pretend GitHub: signs OIDC tokens and serves the JWKS. */
export class FakeGithub {
  /** Times the JWKS was fetched. */
  jwksFetches = 0;
  #key: SigningKey;
  readonly #clock: Clock;

  private constructor(clock: Clock, key: SigningKey) {
    this.#clock = clock;
    this.#key = key;
  }

  static async create(clock: Clock): Promise<FakeGithub> {
    return new FakeGithub(clock, await newKey());
  }

  /** Signs with a new key. The old one leaves the JWKS (GitHub rotates keys). */
  async rotate(): Promise<void> {
    this.#key = await newKey();
  }

  readonly fetch = (url: string, _init: RequestInit): Promise<Response> => {
    if (url !== GITHUB_OIDC_JWKS) {
      return Promise.resolve(new Response("no network", { status: 500 }));
    }
    this.jwksFetches++;
    return Promise.resolve(
      new Response(JSON.stringify({ keys: [this.#key.jwk] }), {
        headers: { "content-type": "application/json" },
      }),
    );
  };

  /**
   * An OIDC token. `claims` replace the defaults of the standard claims
   * (`iss`, `aud`, `iat`, `exp`) and are added to the run's claims; a value of
   * `undefined` removes the claim.
   */
  async sign(
    scope: CiScope,
    claims: Record<string, unknown> = {},
    options: { key?: CryptoKey; lifetimeSeconds?: number } = {},
  ): Promise<string> {
    const now = Math.floor(this.#clock.now().epochMilliseconds / 1000);
    const all: Record<string, unknown> = {
      iss: GITHUB_OIDC_ISSUER,
      aud: TEST_CI_CONFIG.audience,
      iat: now,
      nbf: now,
      exp: now + (options.lifetimeSeconds ?? 300),
      ...runClaims(scope),
      ...claims,
    };
    for (const [name, value] of Object.entries(all)) {
      if (value === undefined) delete all[name];
    }
    return await new SignJWT(all)
      .setProtectedHeader({ alg: "RS256", kid: this.#key.kid })
      .sign(options.key ?? this.#key.privateKey);
  }

  /** A key that is not in the JWKS, for tokens with a bad signature. */
  async strangerKey(): Promise<CryptoKey> {
    return (await newKey()).privateKey;
  }
}

async function newKey() {
  const { publicKey, privateKey } = await generateKeyPair("RS256", {
    extractable: true,
  });
  const kid = `kid-${crypto.randomUUID()}`;
  const jwk = { ...await exportJWK(publicKey), kid, alg: "RS256", use: "sig" };
  return { kid, privateKey: privateKey as CryptoKey, jwk };
}

/**
 * Trades a fresh OIDC token of the scope's workflow for a CI credential
 * through the HTTP route. `send` is the app's handler or a `fetch` to it.
 */
export async function ciBearer(
  send: (request: Request) => Promise<Response>,
  github: FakeGithub,
  scope: CiScope,
  baseUrl = "http://localhost",
): Promise<string> {
  const response = await send(
    new Request(`${baseUrl}/v1/auth/admin/ci/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken: await github.sign(scope) }),
    }),
  );
  const body = await response.json() as { accessToken?: string };
  if (response.status !== 200 || body.accessToken === undefined) {
    throw new Error(`ci exchange answered ${response.status}`);
  }
  return body.accessToken;
}

/** A `CiAuth` that trusts the fake GitHub. */
export function testCiAuth(
  github: FakeGithub,
  options: {
    db: DatabaseSync;
    clock: Clock;
    logger?: Logger;
    config?: CiOidcConfig | undefined;
  },
): CiAuth {
  return new CiAuth({
    db: options.db,
    clock: options.clock,
    ...(options.logger === undefined ? {} : { logger: options.logger }),
    config: "config" in options ? options.config : TEST_CI_CONFIG,
    fetch: github.fetch,
    // Rotation tests need a refetch at once.
    jwks: { cooldownDuration: 0 },
  });
}
