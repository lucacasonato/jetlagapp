// ID token verification for Apple and Google (05 §5.3, §5.5). `jose` checks
// the signature against the provider's JWKS, which is fetched on demand,
// cached, and fetched again when a token names a key that is not cached (key
// rotation). The claims are checked here against the injected clock, so no
// `Date` is involved.
import {
  compactVerify,
  createRemoteJWKSet,
  customFetch,
  errors,
  type FetchImplementation,
} from "jose";
import type { Clock } from "@jetlag/time";
import type { Platform } from "@jetlag/api";
import { constantTimeEqual } from "../auth/tokens.ts";
import {
  IdentityError,
  type IdentityProvider,
  type IdentityProviderName,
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
  fetch?: FetchImplementation;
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
    ...(name === undefined ? {} : { name }),
  };
}

export class JoseIdentityProvider implements IdentityProvider {
  readonly #clock: Clock;
  readonly #skew: Temporal.Duration;
  readonly #providers: Partial<Record<IdentityProviderName, IssuerConfig>>;
  readonly #keys = new Map<IdentityProviderName, KeyResolver>();

  constructor(options: JoseIdentityOptions) {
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
    return identityOf(provider, claims);
  }
}
