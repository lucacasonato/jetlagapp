import type { Platform } from "@jetlag/api";

export type IdentityProviderName = "apple" | "google";

export interface VerifiedIdentity {
  provider: IdentityProviderName;
  /** The provider's stable user id (`sub`). */
  subject: string;
  /** Never logged. */
  email?: string;
  /** The provider asserts that the user controls `email` (05 §5.3). */
  emailVerified: boolean;
  /** An Apple private relay address. */
  isPrivateRelay: boolean;
  /** Google only: the profile name. */
  name?: string;
}

/** The token is not valid for this provider, this client or this attempt. */
export class IdentityError extends Error {
  readonly code = "identity.invalid_token";
  constructor() {
    super("The identity token could not be verified");
    this.name = "IdentityError";
  }
}

/**
 * The provider cannot be asked right now (not configured for the platform,
 * or its keys cannot be fetched). Not the user's fault.
 */
export class IdentityUnavailableError extends Error {
  readonly code = "identity.unavailable";
  constructor() {
    super("The identity provider is not available");
    this.name = "IdentityUnavailableError";
  }
}

export interface VerifyOptions {
  /** Picks the client ids the token's `aud` must be one of. */
  platform: Platform;
  /** The exact value of the token's `nonce` claim: SHA-256 hex of the server nonce. */
  nonce: string;
}

/** Verifies Sign in with Apple / Google ID tokens (05 §5.3, §17.4). */
export interface IdentityProvider {
  /**
   * Throws `IdentityError` if the token isn't valid and
   * `IdentityUnavailableError` if the provider can't be asked.
   */
  verifyIdToken(
    provider: IdentityProviderName,
    idToken: string,
    options: VerifyOptions,
  ): Promise<VerifiedIdentity>;
}
