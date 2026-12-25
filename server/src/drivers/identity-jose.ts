// ID token verification for Apple and Google (05 §5.3, §5.5). `jose` checks
// the signature against the provider's JWKS, which is fetched on demand,
// cached, and fetched again when a token names a key that is not cached (key
// rotation). The claims are checked here against the injected clock, so no
// `Date` is involved.
import {
  compactVerify,
  createRemoteJWKSet,
  customFetch,
  decodeJwt,
  errors,
  importPKCS8,
  type KeyObject,
  SignJWT,
} from "jose";
import type { Clock } from "@jetlag/time";
import type { Platform } from "@jetlag/api";
import { constantTimeEqual } from "../auth/tokens.ts";
import {
  IdentityError,
  type IdentityProvider,
  type IdentityProviderName,
  IdentityRejectedError,
  IdentityUnavailableError,
  type VerifiedIdentity,
  type VerifyOptions,
} from "./identity.ts";

/** What one provider's tokens must look like. */
export interface IssuerConfig {
  /** Accepted values of `iss`. */
  issuers: readonly string[];
  jwksUri: string;
  /** Accepted JWS algorithms. */
  algorithms: readonly string[];
  /** Accepted values of `aud` per platform. A platform without ids is unavailable. */
  audiences: Partial<Record<Platform, readonly string[]>>;
}

export const APPLE_ISSUER: Omit<IssuerConfig, "audiences"> = {
  issuers: ["https://appleid.apple.com"],
  jwksUri: "https://appleid.apple.com/auth/keys",
  algorithms: ["RS256"],
};

export const GOOGLE_ISSUER: Omit<IssuerConfig, "audiences"> = {
  issuers: ["https://accounts.google.com", "accounts.google.com"],
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
  algorithms: ["RS256"],
};

/** Sign in with Apple's REST endpoints (05 §5.6). */
export const APPLE_TOKEN_URI = "https://appleid.apple.com/auth/token";
export const APPLE_REVOKE_URI = "https://appleid.apple.com/auth/revoke";
/** `aud` of the client secret JWT, whatever the endpoint. */
export const APPLE_CLIENT_SECRET_AUDIENCE = "https://appleid.apple.com";

/** Lifetime of a client secret. One is made per request. */
const CLIENT_SECRET_TTL = Temporal.Duration.from({ minutes: 5 });
/** One call to Apple's token endpoints. */
const REQUEST_TIMEOUT = Temporal.Duration.from({ seconds: 5 });

/**
 * The key that signs the client secret (`ES256`, a Sign in with Apple key from
 * the developer account). The client secret is a short JWT: `iss` is the team
 * id, `sub` the client id, `aud` Apple.
 */
export interface AppleClientConfig {
  teamId: string;
  keyId: string;
  /** PKCS#8 PEM, or a loader for a key made at run time (the dev stack). */
  privateKey: string | (() => Promise<CryptoKey | KeyObject>);
  tokenUri?: string;
  revokeUri?: string;
}

/** How far a token's clock may differ from ours. */
export const CLOCK_SKEW: Temporal.Duration = Temporal.Duration.from({
  seconds: 60,
});

export interface JoseIdentityOptions {
  clock: Clock;
  /** A provider that is missing here is unavailable. */
  providers: Partial<Record<IdentityProviderName, IssuerConfig>>;
  skew?: Temporal.Duration;
  /** Defaults to the global `fetch`. For tests. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Needed to exchange and revoke Apple refresh tokens. */
  apple?: AppleClientConfig;
  /** `jose` defaults: 10 minutes, and 30 seconds between refetches. */
  jwks?: { cacheMaxAge?: number; cooldownDuration?: number };
}

type Claims = Record<string, unknown>;

type KeyResolver = ReturnType<typeof createRemoteJWKSet>;

const asBool = (value: unknown): boolean | undefined =>
  value === true || value === "true"
    ? true
    : value === false || value === "false"
    ? false
    : undefined;

function instantOf(seconds: unknown): Temporal.Instant | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return undefined;
  }
  return Temporal.Instant.fromEpochMilliseconds(Math.trunc(seconds * 1000));
}

/**
 * Checks `iss`, `aud`, `exp`, `iat`, `nbf`, `sub` and `nonce`. Throws
 * `IdentityError` if any fails: one error for all of them, so the answer does
 * not tell which check it was.
 */
export function checkClaims(
  claims: Claims,
  expected: {
    issuers: readonly string[];
    audiences: readonly string[];
    nonce: string;
    now: Temporal.Instant;
    skew: Temporal.Duration;
  },
): void {
  const { now, skew } = expected;
  const exp = instantOf(claims["exp"]);
  const iat = instantOf(claims["iat"]);
  const nbf = claims["nbf"] === undefined
    ? undefined
    : instantOf(claims["nbf"]);
  const aud = claims["aud"];
  const audiences = typeof aud === "string"
    ? [aud]
    : Array.isArray(aud)
    ? aud.filter((a): a is string => typeof a === "string")
    : [];
  const nonce = claims["nonce"];
  const ok = typeof claims["iss"] === "string" &&
    expected.issuers.includes(claims["iss"]) &&
    audiences.some((a) => expected.audiences.includes(a)) &&
    exp !== undefined &&
    Temporal.Instant.compare(exp.add(skew), now) > 0 &&
    iat !== undefined &&
    Temporal.Instant.compare(iat.subtract(skew), now) <= 0 &&
    (claims["nbf"] === undefined ||
      (nbf !== undefined &&
        Temporal.Instant.compare(nbf.subtract(skew), now) <= 0)) &&
    typeof claims["sub"] === "string" && claims["sub"] !== "" &&
    typeof nonce === "string" && constantTimeEqual(nonce, expected.nonce);
  if (!ok) throw new IdentityError();
}

function identityOf(
  provider: IdentityProviderName,
  claims: Claims,
  audience: string,
): VerifiedIdentity {
  const email = typeof claims["email"] === "string" && claims["email"] !== ""
    ? claims["email"]
    : undefined;
  const claimed = asBool(claims["email_verified"]);
  // Apple's emails count as verified, private relay included (05 §5.3). Only
  // an explicit `false` says otherwise. Google must say `true`.
  const emailVerified = email !== undefined &&
    (provider === "apple" ? claimed !== false : claimed === true);
  const relay = provider === "apple" && email !== undefined && (
    asBool(claims["is_private_email"]) === true ||
    email.toLowerCase().endsWith("@privaterelay.appleid.com")
  );
  const name = provider === "google" && typeof claims["name"] === "string" &&
      claims["name"].trim() !== ""
    ? claims["name"]
    : undefined;
  return {
    provider,
    subject: claims["sub"] as string,
    ...(email === undefined ? {} : { email }),
    emailVerified,
    isPrivateRelay: relay,
    audience,
    ...(name === undefined ? {} : { name }),
  };
}

export class JoseIdentityProvider implements IdentityProvider {
  readonly #clock: Clock;
  readonly #skew: Temporal.Duration;
  readonly #providers: Partial<Record<IdentityProviderName, IssuerConfig>>;
  readonly #keys = new Map<IdentityProviderName, KeyResolver>();
  readonly #fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly #apple: AppleClientConfig | undefined;
  #appleKey: Promise<CryptoKey | KeyObject> | undefined;

  constructor(options: JoseIdentityOptions) {
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#apple = options.apple;
    this.#clock = options.clock;
    this.#skew = options.skew ?? CLOCK_SKEW;
    this.#providers = options.providers;
    for (const [name, config] of Object.entries(options.providers)) {
      this.#keys.set(
        name as IdentityProviderName,
        createRemoteJWKSet(new URL(config.jwksUri), {
          ...options.jwks,
          timeoutDuration: 5000,
          ...(options.fetch === undefined
            ? {}
            : { [customFetch]: options.fetch }),
        }),
      );
    }
  }

  async verifyIdToken(
    provider: IdentityProviderName,
    idToken: string,
    options: VerifyOptions,
  ): Promise<VerifiedIdentity> {
    const config = this.#providers[provider];
    const audiences = config?.audiences[options.platform] ?? [];
    const keys = this.#keys.get(provider);
    if (config === undefined || keys === undefined || audiences.length === 0) {
      throw new IdentityUnavailableError();
    }
    let claims: Claims;
    try {
      const { payload } = await compactVerify(idToken, keys, {
        algorithms: [...config.algorithms],
      });
      const parsed: unknown = JSON.parse(new TextDecoder().decode(payload));
      if (typeof parsed !== "object" || parsed === null) {
        throw new IdentityError();
      }
      claims = parsed as Claims;
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      // A token that is wrong in itself is the user's problem. Keys that
      // cannot be fetched (network, timeout, bad answer) are ours.
      if (
        error instanceof errors.JWSInvalid ||
        error instanceof errors.JWSSignatureVerificationFailed ||
        error instanceof errors.JWKSNoMatchingKey ||
        error instanceof errors.JWKSMultipleMatchingKeys ||
        error instanceof errors.JOSEAlgNotAllowed ||
        error instanceof errors.JOSENotSupported ||
        error instanceof SyntaxError
      ) {
        throw new IdentityError();
      }
      throw new IdentityUnavailableError();
    }
    checkClaims(claims, {
      issuers: config.issuers,
      audiences,
      nonce: options.nonce,
      now: this.#clock.now(),
      skew: this.#skew,
    });
    const aud = claims["aud"];
    const audience = (typeof aud === "string" ? [aud] : aud as string[]).find(
      (a) => audiences.includes(a),
    )!;
    return identityOf(provider, claims, audience);
  }

  async exchangeAuthorizationCode(
    _provider: "apple",
    code: string,
    options: { clientId: string; subject: string },
  ): Promise<{ refreshToken: string }> {
    const apple = this.#appleOrThrow();
    const response = await this.#post(apple.tokenUri ?? APPLE_TOKEN_URI, {
      client_id: options.clientId,
      client_secret: await this.#clientSecret(apple, options.clientId),
      code,
      grant_type: "authorization_code",
    });
    const body = await response.json().catch(() => null) as
      | { refresh_token?: unknown; id_token?: unknown }
      | null;
    // The code must belong to the person who signed in, not to someone else.
    let subject: unknown;
    try {
      subject = typeof body?.id_token === "string"
        ? decodeJwt(body.id_token).sub
        : undefined;
    } catch {
      subject = undefined;
    }
    if (
      typeof body?.refresh_token !== "string" || body.refresh_token === "" ||
      subject !== options.subject
    ) {
      throw new IdentityRejectedError();
    }
    return { refreshToken: body.refresh_token };
  }

  async revoke(
    _provider: "apple",
    refreshToken: string,
    options: { clientId: string },
  ): Promise<void> {
    const apple = this.#appleOrThrow();
    await this.#post(apple.revokeUri ?? APPLE_REVOKE_URI, {
      client_id: options.clientId,
      client_secret: await this.#clientSecret(apple, options.clientId),
      token: refreshToken,
      token_type_hint: "refresh_token",
    }, { invalidGrantIsOk: true });
  }

  #appleOrThrow(): AppleClientConfig {
    if (this.#apple === undefined) throw new IdentityUnavailableError();
    return this.#apple;
  }

  async #clientSecret(
    apple: AppleClientConfig,
    clientId: string,
  ): Promise<string> {
    const { privateKey } = apple;
    this.#appleKey ??= typeof privateKey === "string"
      ? importPKCS8(privateKey, "ES256")
      : privateKey();
    const now = this.#clock.now();
    return await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: apple.keyId })
      .setIssuer(apple.teamId)
      .setSubject(clientId)
      .setAudience(APPLE_CLIENT_SECRET_AUDIENCE)
      .setIssuedAt(Math.floor(now.epochMilliseconds / 1000))
      .setExpirationTime(
        Math.floor(now.add(CLIENT_SECRET_TTL).epochMilliseconds / 1000),
      )
      .sign(await this.#appleKey);
  }

  /**
   * A form POST to one of Apple's endpoints. Network errors, timeouts, 429 and
   * 5xx are `IdentityUnavailableError` (worth retrying), every other failure
   * is `IdentityRejectedError`.
   */
  async #post(
    url: string,
    form: Record<string, string>,
    options: { invalidGrantIsOk?: boolean } = {},
  ): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString(),
        redirect: "manual",
        signal: AbortSignal.timeout(
          REQUEST_TIMEOUT.total({ unit: "milliseconds" }),
        ),
      });
    } catch {
      throw new IdentityUnavailableError();
    }
    if (response.ok) return response;
    const body = await response.json().catch(() => null) as
      | { error?: unknown }
      | null;
    if (response.status === 429 || response.status >= 500) {
      throw new IdentityUnavailableError();
    }
    // Apple no longer knows the token: nothing is left to revoke.
    if (options.invalidGrantIsOk && body?.error === "invalid_grant") {
      return response;
    }
    throw new IdentityRejectedError();
  }
}
