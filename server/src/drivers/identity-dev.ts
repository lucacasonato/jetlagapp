// The dev OIDC issuer (05 §17.4). It signs ID tokens for fixture identities,
// so Apple and Google sign-in work offline. It is a separate process started
// by `tools/dev-stack` (see `server/src/dev-issuer.ts`). The server trusts it
// only with `APP_ENV=local|test` (`createIdentityProvider`).
//
// Each provider has its own issuer, `<base>/apple` and `<base>/google`, with
// its own key, so the server's checks are the same as for the real ones.
import {
  decodeJwt,
  exportJWK,
  generateKeyPair,
  type JWK,
  type KeyObject,
  SignJWT,
} from "jose";
import type { Clock } from "@jetlag/time";
import type { IdentityProviderName } from "./identity.ts";
import {
  APPLE_CLIENT_SECRET_AUDIENCE,
  type AppleClientConfig,
  type IssuerConfig,
} from "./identity-jose.ts";

/** `aud` of the dev tokens. Every platform accepts it. */
export const DEV_CLIENT_IDS: Record<IdentityProviderName, string> = {
  apple: "dev.jetlag.apple",
  google: "dev.jetlag.google",
};

export const DEFAULT_DEV_ISSUER_URL = "http://localhost:8444";

const PLATFORMS = ["web", "ios", "android"] as const;

/** How the server trusts the dev issuer at `base`. */
export function devIssuerConfigs(
  base: string,
): Record<IdentityProviderName, IssuerConfig> {
  const root = base.replace(/\/+$/, "");
  const config = (name: IdentityProviderName): IssuerConfig => ({
    issuers: [`${root}/${name}`],
    jwksUri: `${root}/${name}/jwks`,
    algorithms: ["ES256"],
    audiences: Object.fromEntries(
      PLATFORMS.map((p) => [p, [DEV_CLIENT_IDS[name]]]),
    ),
  });
  return { apple: config("apple"), google: config("google") };
}

/**
 * How the server calls the dev issuer's Apple endpoints (`/apple/auth/token`
 * and `/apple/auth/revoke`). The client secret is signed with a key made on
 * first use: the issuer reads the claims of the secret but not its signature.
 */
export function devAppleClient(base: string): AppleClientConfig {
  const root = base.replace(/\/+$/, "");
  return {
    teamId: "DEVTEAM001",
    keyId: "DEVKEY0001",
    privateKey: async () =>
      (await generateKeyPair("ES256", { extractable: true })).privateKey,
    tokenUri: `${root}/apple/auth/token`,
    revokeUri: `${root}/apple/auth/revoke`,
  };
}

/** A refresh token the issuer has handed out for an authorization code. */
export interface DevGrant {
  refreshToken: string;
  /** The `sub` of the fixture. */
  subject: string;
  /** The `client_id` of the exchange. */
  clientId: string;
  revoked: boolean;
}

/** A person the account chooser offers. */
export interface DevFixture {
  /** Stable name, such as `ada`. */
  id: string;
  provider: IdentityProviderName;
  /** The provider's user id. */
  sub: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
  privateRelay?: boolean;
}

export const DEV_FIXTURES: readonly DevFixture[] = [
  {
    id: "ada",
    provider: "google",
    sub: "dev-google-ada",
    name: "Ada Lovelace",
    email: "ada@example.test",
    emailVerified: true,
  },
  {
    id: "unverified",
    provider: "google",
    sub: "dev-google-unverified",
    name: "Unverified Una",
    email: "una@example.test",
    emailVerified: false,
  },
  {
    id: "grace",
    provider: "apple",
    sub: "dev-apple-grace",
    email: "grace@example.test",
    emailVerified: true,
  },
  {
    id: "relay",
    provider: "apple",
    sub: "dev-apple-relay",
    email: "r4nd0m@privaterelay.appleid.com",
    emailVerified: true,
    privateRelay: true,
  },
  {
    id: "no-email",
    provider: "apple",
    sub: "dev-apple-no-email",
  },
];

export interface DevIssuerOptions {
  clock: Clock;
  /** Where the issuer is reachable, such as `http://localhost:8444`. */
  baseUrl: string;
  fixtures?: readonly DevFixture[];
}

interface ProviderKey {
  kid: string;
  privateKey: KeyObject | CryptoKey;
  jwk: JWK;
}

const TOKEN_TTL = Temporal.Duration.from({ minutes: 10 });

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/**
 * An OIDC issuer for fixture identities.
 *
 * - `GET  /<provider>/.well-known/openid-configuration`, `GET /<provider>/jwks`
 * - `GET  /<provider>/authorize?nonce=&redirect_uri=&state=`: the account
 *   chooser. A choice redirects to `redirect_uri#id_token=…&state=…`.
 * - `POST /<provider>/token {fixture, nonce, audience?}` answers `{id_token}`
 *   without the chooser, for tests and the debug sign-in entry.
 * - Apple only, with the shapes of Apple's REST API: the redirect and the
 *   `/token` answer also carry an authorization code, `POST /apple/auth/token`
 *   trades it for a refresh token, and `POST /apple/auth/revoke` revokes one
 *   (`grants` and `revokeCalls` say what happened).
 *
 * `nonce` is the exact value the token carries (SHA-256 hex of the server's
 * nonce, 05 §5.3).
 */
export class DevIssuer {
  readonly baseUrl: string;
  readonly #clock: Clock;
  readonly #fixtures: readonly DevFixture[];
  #keys: Record<IdentityProviderName, ProviderKey>;
  /** Authorization codes not yet exchanged. */
  readonly #codes = new Map<string, DevFixture>();
  #counter = 0;
  #failRevokes = 0;
  /** Refresh tokens handed out by `/apple/auth/token`, in order. */
  readonly grants: DevGrant[] = [];
  /** Claims of the client secret of every `/apple/auth/revoke` call. */
  readonly revokeCalls: Record<string, unknown>[] = [];

  private constructor(
    options: DevIssuerOptions,
    keys: Record<IdentityProviderName, ProviderKey>,
  ) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.#clock = options.clock;
    this.#fixtures = options.fixtures ?? DEV_FIXTURES;
    this.#keys = keys;
  }

  static async create(options: DevIssuerOptions): Promise<DevIssuer> {
    const [apple, google] = await Promise.all([newKey(), newKey()]);
    return new DevIssuer(options, { apple, google });
  }

  issuerOf(provider: IdentityProviderName): string {
    return `${this.baseUrl}/${provider}`;
  }

  /** Replaces the signing key of a provider (tests of key rotation). */
  async rotateKey(provider: IdentityProviderName): Promise<void> {
    this.#keys = { ...this.#keys, [provider]: await newKey() };
  }

  /** Signs an ID token for `fixture` with the given `nonce` claim. */
  async issue(
    fixtureId: string,
    nonce: string,
    options: { audience?: string } = {},
  ): Promise<string | null> {
    const fixture = this.#fixtures.find((f) => f.id === fixtureId);
    if (fixture === undefined) return null;
    return await this.#sign(fixture, nonce, options.audience);
  }

  /** A one-time authorization code for an Apple fixture, as the app gets it. */
  issueAuthorizationCode(fixtureId: string): string | null {
    const fixture = this.#fixtures.find((f) => f.id === fixtureId);
    if (fixture === undefined || fixture.provider !== "apple") return null;
    return this.#newCode(fixture);
  }

  /** The next `count` revoke calls answer 500 (tests of the retry). */
  failNextRevokes(count: number): void {
    this.#failRevokes = count;
  }

  #newCode(fixture: DevFixture): string {
    const code = `dev-code-${++this.#counter}-${crypto.randomUUID()}`;
    this.#codes.set(code, fixture);
    return code;
  }

  async #sign(
    fixture: DevFixture,
    nonce: string,
    audience?: string,
  ): Promise<string> {
    const key = this.#keys[fixture.provider];
    const now = this.#clock.now();
    const seconds = (at: Temporal.Instant) =>
      Math.floor(at.epochMilliseconds / 1000);
    const claims: Record<string, unknown> = { nonce };
    if (fixture.name !== undefined) claims["name"] = fixture.name;
    if (fixture.email !== undefined) {
      claims["email"] = fixture.email;
      // Apple sends the flag as a string, Google as a boolean.
      claims["email_verified"] = fixture.provider === "apple"
        ? String(fixture.emailVerified === true)
        : fixture.emailVerified === true;
    }
    if (fixture.privateRelay === true) claims["is_private_email"] = "true";
    return await new SignJWT(claims)
      .setProtectedHeader({ alg: "ES256", kid: key.kid })
      .setIssuer(this.issuerOf(fixture.provider))
      .setAudience(audience ?? DEV_CLIENT_IDS[fixture.provider])
      .setSubject(fixture.sub)
      .setIssuedAt(seconds(now))
      .setExpirationTime(seconds(now.add(TOKEN_TTL)))
      .sign(key.privateKey);
  }

  async handler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const match = /^\/(apple|google)(\/.*)$/.exec(url.pathname);
    if (match === null) return json({ error: "not_found" }, 404);
    const provider = match[1] as IdentityProviderName;
    const rest = match[2]!;
    const get = request.method === "GET";
    if (get && rest === "/.well-known/openid-configuration") {
      return json({
        issuer: this.issuerOf(provider),
        jwks_uri: `${this.issuerOf(provider)}/jwks`,
        authorization_endpoint: `${this.issuerOf(provider)}/authorize`,
        response_types_supported: ["id_token"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["ES256"],
      });
    }
    if (get && rest === "/jwks") {
      return json({ keys: [this.#keys[provider].jwk] });
    }
    if (get && rest === "/authorize") {
      return await this.#chooser(provider, url);
    }
    if (request.method === "POST" && rest === "/token") {
      const body = await request.json().catch(() => null) as
        | { fixture?: unknown; nonce?: unknown; audience?: unknown }
        | null;
      if (
        typeof body?.fixture !== "string" || typeof body.nonce !== "string" ||
        (body.audience !== undefined && typeof body.audience !== "string")
      ) {
        return json({ error: "invalid_request" }, 400);
      }
      const fixture = this.#fixtures.find((f) =>
        f.id === body.fixture && f.provider === provider
      );
      if (fixture === undefined) return json({ error: "unknown_fixture" }, 404);
      return json({
        id_token: await this.#sign(
          fixture,
          body.nonce,
          body.audience as string | undefined,
        ),
        ...(provider === "apple"
          ? { authorization_code: this.#newCode(fixture) }
          : {}),
      });
    }
    if (provider === "apple" && request.method === "POST") {
      if (rest === "/auth/token") return await this.#exchange(request);
      if (rest === "/auth/revoke") return await this.#revoke(request);
    }
    return json({ error: "not_found" }, 404);
  }

  /** The claims of a client secret, or `null` if it can't be one. */
  #clientSecretClaims(
    form: URLSearchParams,
  ): Record<string, unknown> | null {
    const clientId = form.get("client_id");
    const secret = form.get("client_secret");
    if (clientId === null || secret === null) return null;
    try {
      const claims = decodeJwt(secret);
      const exp = claims.exp;
      const ok = claims.sub === clientId &&
        typeof claims.iss === "string" && claims.iss !== "" &&
        claims.aud === APPLE_CLIENT_SECRET_AUDIENCE &&
        typeof exp === "number" &&
        exp * 1000 > this.#clock.now().epochMilliseconds;
      return ok ? { ...claims } : null;
    } catch {
      return null;
    }
  }

  /** `POST /apple/auth/token` with `grant_type=authorization_code`. */
  async #exchange(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    if (this.#clientSecretClaims(form) === null) {
      return json({ error: "invalid_client" }, 400);
    }
    const code = form.get("code") ?? "";
    const fixture = this.#codes.get(code);
    if (form.get("grant_type") !== "authorization_code" || !fixture) {
      return json({ error: "invalid_grant" }, 400);
    }
    // A code works once.
    this.#codes.delete(code);
    const clientId = form.get("client_id")!;
    const refreshToken = `dev-refresh-${++this
      .#counter}-${crypto.randomUUID()}`;
    this.grants.push({
      refreshToken,
      subject: fixture.sub,
      clientId,
      revoked: false,
    });
    return json({
      access_token: `dev-access-${crypto.randomUUID()}`,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refreshToken,
      id_token: await this.#sign(fixture, "", clientId),
    });
  }

  /** `POST /apple/auth/revoke`. */
  async #revoke(request: Request): Promise<Response> {
    const form = new URLSearchParams(await request.text());
    const claims = this.#clientSecretClaims(form);
    if (claims === null) return json({ error: "invalid_client" }, 400);
    this.revokeCalls.push(claims);
    if (this.#failRevokes > 0) {
      this.#failRevokes--;
      return json({ error: "server_error" }, 500);
    }
    const grant = this.grants.find((g) =>
      g.refreshToken === form.get("token") &&
      g.clientId === form.get("client_id")
    );
    if (grant === undefined) return json({ error: "invalid_grant" }, 400);
    grant.revoked = true;
    return new Response(null, { status: 200 });
  }

  async #chooser(
    provider: IdentityProviderName,
    url: URL,
  ): Promise<Response> {
    const nonce = url.searchParams.get("nonce") ?? "";
    const state = url.searchParams.get("state") ?? "";
    const redirect = url.searchParams.get("redirect_uri");
    let target: URL | null = null;
    try {
      target = redirect === null ? null : new URL(redirect);
    } catch {
      target = null;
    }
    if (
      nonce === "" ||
      (target !== null &&
        /^(javascript|data|vbscript):$/i.test(target.protocol))
    ) {
      return json({ error: "invalid_request" }, 400);
    }
    const rows: string[] = [];
    for (const fixture of this.#fixtures) {
      if (fixture.provider !== provider) continue;
      const token = await this.#sign(fixture, nonce);
      const label = escapeHtml(
        fixture.name ?? fixture.email ?? "(no name, no email)",
      );
      const detail = escapeHtml(
        [
          fixture.id,
          fixture.email,
          fixture.emailVerified === false ? "email not verified" : undefined,
          fixture.privateRelay === true ? "private relay" : undefined,
        ].filter(Boolean).join(" · "),
      );
      if (target === null) {
        rows.push(`<li><b>${label}</b> <small>${detail}</small></li>`);
        continue;
      }
      const link = new URL(target);
      link.hash = new URLSearchParams({
        id_token: token,
        state,
        ...(provider === "apple" ? { code: this.#newCode(fixture) } : {}),
      }).toString();
      rows.push(
        `<li><a href="${
          escapeHtml(link.toString())
        }"><b>${label}</b> <small>${detail}</small></a></li>`,
      );
    }
    const html = `<!doctype html><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<title>Dev sign-in</title>` +
      `<h1>Dev ${escapeHtml(provider)} sign-in</h1>` +
      `<p>Fixture accounts. This page exists only in local and test runs.</p>` +
      `<ul>${rows.join("")}</ul>`;
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
}

async function newKey(): Promise<ProviderKey> {
  const { publicKey, privateKey } = await generateKeyPair("ES256", {
    extractable: true,
  });
  const kid = `dev-${crypto.randomUUID()}`;
  const jwk = await exportJWK(publicKey);
  return {
    kid,
    privateKey,
    jwk: { ...jwk, kid, alg: "ES256", use: "sig" },
  };
}
