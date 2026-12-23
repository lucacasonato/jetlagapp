export type IdentityProviderName = "apple" | "google";

export interface VerifiedIdentity {
  provider: IdentityProviderName;
  /** The provider's stable user id (`sub`). */
  subject: string;
  email?: string;
  emailVerified: boolean;
}

export class IdentityError extends Error {
  readonly code = "identity.invalid_token";
  constructor() {
    super("The identity token could not be verified");
    this.name = "IdentityError";
  }
}

/** Verifies Sign in with Apple / Google ID tokens (05 §5, §17.2). */
export interface IdentityProvider {
  /** Throws `IdentityError` if the token isn't valid for `provider`. */
  verifyIdToken(
    provider: IdentityProviderName,
    idToken: string,
  ): Promise<VerifiedIdentity>;
}

/**
 * Stub that accepts only tokens it was given. `IDP=dev` uses it until the dev
 * OIDC issuer exists.
 * TODO(AUTH-03): replace with the dev issuer and the real ID-token verifier.
 */
export class StubIdentityProvider implements IdentityProvider {
  readonly #identities = new Map<string, VerifiedIdentity>();

  /** Makes `idToken` verify as `identity`. */
  register(idToken: string, identity: VerifiedIdentity): void {
    this.#identities.set(idToken, identity);
  }

  verifyIdToken(
    provider: IdentityProviderName,
    idToken: string,
  ): Promise<VerifiedIdentity> {
    const identity = this.#identities.get(idToken);
    if (!identity || identity.provider !== provider) {
      return Promise.reject(new IdentityError());
    }
    return Promise.resolve(identity);
  }
}
