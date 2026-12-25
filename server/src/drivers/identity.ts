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
  /**
   * The client id the token was issued to (the matching `aud`). Apple wants
   * the same one when a refresh token is exchanged or revoked.
   */
  audience: string;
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

/** The provider refused a request that retrying will not fix. */
export class IdentityRejectedError extends Error {
  readonly code = "identity.rejected";
  constructor() {
    super("The identity provider rejected the request");
    this.name = "IdentityRejectedError";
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

  /**
   * Sign in with Apple: trades the authorization code that came with the ID
   * token for the user's refresh token. `clientId` is the `audience` of the
   * verified identity. Throws `IdentityRejectedError` for a code Apple does
   * not accept and `IdentityUnavailableError` if Apple can't be asked.
   */
  exchangeAuthorizationCode(
    provider: "apple",
    code: string,
    options: { clientId: string; subject: string },
  ): Promise<{ refreshToken: string }>;

  /**
   * Sign in with Apple: revokes a refresh token (05 §5.6). A token that Apple
   * no longer knows counts as revoked. Throws `IdentityRejectedError` when
   * Apple refuses and retrying would not help, and `IdentityUnavailableError`
   * when it is worth retrying.
   */
  revoke(
    provider: "apple",
    refreshToken: string,
    options: { clientId: string },
  ): Promise<void>;
}
