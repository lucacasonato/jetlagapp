// Sign in with Apple and Google (05 §5.3, §5.5). The client asks for a nonce,
// has the provider put its SHA-256 into the ID token, and sends the token with
// the nonce. The server verifies the token (`IdentityProvider`), burns the
// nonce, and finds or creates the account.
//
// Accounts are never linked by email. A new Apple or Google identity whose
// verified email belongs to an existing account is refused with
// `email_in_use`: the user signs in with the existing method first and links
// the identity from the settings (explicit linking is a later task).
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import type { SocialNonce } from "@jetlag/api";
import { instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import {
  IdentityError,
  type IdentityProvider,
  type IdentityProviderName,
  IdentityRejectedError,
  IdentityUnavailableError,
  type VerifiedIdentity,
} from "../drivers/identity.ts";
import type { Logger } from "../log.ts";
import { type AccountService, normalizeDisplayName } from "./accounts.ts";
import { sealAppleToken } from "./apple-token.ts";
import { normalizeEmail, type SignedInUser } from "./email.ts";
import type { ClientInfo, DeviceInfo, SessionService } from "./sessions.ts";
import { hashSecret, newId, newSecret } from "./tokens.ts";

export const NONCE_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 10,
});
/** Used nonces and expired ones are kept this long, then deleted. */
const NONCE_KEEP = Temporal.Duration.from({ hours: 1 });

const RAW_NONCE = /^[A-Za-z0-9_-]{43}$/;

export class SocialError extends Error {
  constructor(readonly code: "identity_invalid" | "email_in_use") {
    super(code);
    this.name = "SocialError";
  }
}

export interface SocialSignInInput {
  idToken: string;
  /** The nonce as issued, not hashed. */
  nonce: string;
  /**
   * Apple only. Traded for a refresh token that is kept to revoke it when the
   * account is deleted.
   */
  authorizationCode?: string;
  device: DeviceInfo;
  /** For a new account. */
  displayName?: string;
  /** For a new account. Defaults to the device locale, then `en`. */
  locale?: string;
}

export interface SocialSignInResult extends SignedInUser {
  /** `false`: the account still needs a verified email (05 §5.3). */
  emailVerified: boolean;
}

export class SocialService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #identity: IdentityProvider;
  readonly #accounts: AccountService;
  readonly #sessions: SessionService;
  readonly #tokenKey: string | undefined;

  constructor(options: {
    db: DatabaseSync;
    clock: Clock;
    logger?: Logger | undefined;
    identity: IdentityProvider;
    accounts: AccountService;
    sessions: SessionService;
    /**
     * `AUTH_SECRET`, the key for the Apple refresh token at rest. Without it
     * no token is kept.
     */
    tokenKey?: string | undefined;
  }) {
    this.#tokenKey = options.tokenKey;
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#identity = options.identity;
    this.#accounts = options.accounts;
    this.#sessions = options.sessions;
  }

  /** A nonce for one attempt. Only its hash is stored. */
  async issueNonce(): Promise<SocialNonce> {
    const nonce = newSecret();
    const hash = await hashSecret(nonce);
    const now = this.#clock.now();
    const expiresAt = now.add(NONCE_TTL);
    this.#db.prepare("DELETE FROM social_nonces WHERE expires_at < ?").run(
      instantToDb(now.subtract(NONCE_KEEP)),
    );
    this.#db.prepare(
      "INSERT INTO social_nonces (nonce_hash, expires_at) VALUES (?, ?)",
    ).run(hash, instantToDb(expiresAt));
    return { nonce, expiresAt };
  }

  /**
   * Throws `IdentityError` or `SocialError("identity_invalid")` for a token or
   * nonce that is not valid, `IdentityUnavailableError` if the provider cannot
   * be asked, and `SocialError("email_in_use")` as described above.
   */
  async signIn(
    provider: IdentityProviderName,
    input: SocialSignInInput,
    client: ClientInfo = {},
  ): Promise<SocialSignInResult> {
    try {
      return await this.#signIn(provider, input, client);
    } catch (error) {
      const reason = error instanceof SocialError
        ? error.code
        : error instanceof IdentityError
        ? "identity_invalid"
        : error instanceof IdentityUnavailableError
        ? "unavailable"
        : undefined;
      if (reason !== undefined) {
        this.#logger?.warn("auth.social_rejected", { provider, reason });
      }
      throw error;
    }
  }

  async #signIn(
    provider: IdentityProviderName,
    input: SocialSignInInput,
    client: ClientInfo,
  ): Promise<SocialSignInResult> {
    // The token carries the hash, so the raw nonce must match the token and
    // be one that we issued.
    if (!RAW_NONCE.test(input.nonce)) throw new SocialError("identity_invalid");
    const nonceHash = await hashSecret(input.nonce);
    const identity = await this.#identity.verifyIdToken(
      provider,
      input.idToken,
      { platform: input.device.platform, nonce: nonceHash },
    );

    const { userId, created, emailVerified } = transaction(this.#db, () => {
      this.#consumeNonce(nonceHash);
      return this.#findOrCreate(identity, input);
    });
    if (provider === "apple" && input.authorizationCode !== undefined) {
      await this.#keepRefreshToken(identity, userId, input.authorizationCode);
    }
    const hasPasskey = this.#db.prepare(
      "SELECT 1 FROM passkeys WHERE user_id = ? LIMIT 1",
    ).get(userId) !== undefined;
    const session = await this.#sessions.createSession(
      userId,
      input.device,
      client,
    );
    this.#audit(userId, created ? "social.sign_up" : "social.sign_in", client, {
      provider,
    });
    this.#logger?.info("auth.social_sign_in", {
      provider,
      userId,
      created,
      emailVerified,
    });
    return { session, isNewUser: created, hasPasskey, emailVerified };
  }

  /**
   * Trades the authorization code for Apple's refresh token and stores it
   * sealed, for the revocation at deletion. Never fails the sign-in: the
   * person is who the ID token says, whatever happens to the code.
   */
  async #keepRefreshToken(
    identity: VerifiedIdentity,
    userId: string,
    code: string,
  ): Promise<void> {
    if (this.#tokenKey === undefined) return;
    try {
      const { refreshToken } = await this.#identity.exchangeAuthorizationCode(
        "apple",
        code,
        { clientId: identity.audience, subject: identity.subject },
      );
      const row = this.#db.prepare(
        `SELECT id FROM oauth_identities WHERE provider = 'apple' AND subject = ?`,
      ).get(identity.subject) as { id: string } | undefined;
      if (row === undefined) return;
      const sealed = await sealAppleToken(this.#tokenKey, row.id, refreshToken);
      this.#db.prepare(
        `UPDATE oauth_identities
         SET apple_refresh_token_sealed = ?, apple_client_id = ? WHERE id = ?`,
      ).run(sealed, identity.audience, row.id);
      this.#logger?.info("auth.apple_token_stored", { userId });
    } catch (error) {
      this.#logger?.warn("auth.apple_token_failed", {
        userId,
        reason: error instanceof IdentityUnavailableError
          ? "unavailable"
          : error instanceof IdentityRejectedError
          ? "rejected"
          : "error",
      });
    }
  }

  /** Marks the nonce used. Fails if it is unknown, expired or used already. */
  #consumeNonce(hash: string): void {
    const now = instantToDb(this.#clock.now());
    const { changes } = this.#db.prepare(
      `UPDATE social_nonces SET consumed_at = ?
       WHERE nonce_hash = ? AND consumed_at IS NULL AND expires_at > ?`,
    ).run(now, hash, now);
    if (changes !== 1) throw new SocialError("identity_invalid");
  }

  #findOrCreate(
    identity: VerifiedIdentity,
    input: SocialSignInInput,
  ): { userId: string; created: boolean; emailVerified: boolean } {
    const known = this.#db.prepare(
      `SELECT u.id, u.verified_at, u.deleted_at
       FROM oauth_identities i JOIN users u ON u.id = i.user_id
       WHERE i.provider = ? AND i.subject = ?`,
    ).get(identity.provider, identity.subject) as
      | { id: string; verified_at: string | null; deleted_at: string | null }
      | undefined;
    if (known !== undefined) {
      // Later sign-ins need neither an email nor the name. What we stored at
      // the first one stays.
      if (known.deleted_at !== null) throw new SocialError("identity_invalid");
      return {
        userId: known.id,
        created: false,
        emailVerified: known.verified_at !== null,
      };
    }

    // Only an email that the provider vouches for is a contact (05 §5.5).
    const email = identity.email === undefined
      ? undefined
      : normalizeEmail(identity.email);
    const verifiedEmail = identity.emailVerified ? email : undefined;
    if (verifiedEmail !== undefined) {
      const taken = this.#db.prepare(
        `SELECT 1 FROM user_contacts WHERE kind = 'email'
         AND value_normalized = ?`,
      ).get(verifiedEmail);
      if (taken !== undefined) throw new SocialError("email_in_use");
    }

    const userId = this.#accounts.createUser({
      ...nameFor(identity, input),
      locale: input.locale ?? input.device.locale ?? "en",
      verified: verifiedEmail !== undefined,
    });
    const now = instantToDb(this.#clock.now());
    if (verifiedEmail !== undefined) {
      this.#db.prepare(
        `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
           verified_at, is_primary)
         VALUES (?, ?, 'email', ?, ?, 1)`,
      ).run(newId("con"), userId, verifiedEmail, now);
    }
    this.#db.prepare(
      `INSERT INTO oauth_identities (id, user_id, provider, subject,
         email_at_link, email_verified, is_private_relay)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId("idn"),
      userId,
      identity.provider,
      identity.subject,
      email ?? null,
      verifiedEmail === undefined ? 0 : 1,
      identity.isPrivateRelay ? 1 : 0,
    );
    return {
      userId,
      created: true,
      emailVerified: verifiedEmail !== undefined,
    };
  }

  /** `details` must not hold tokens, emails or other secrets. */
  #audit(
    userId: string,
    kind: string,
    client: ClientInfo,
    details: Record<string, string>,
  ): void {
    this.#db.prepare(
      `INSERT INTO security_audit (id, at, user_id, kind, ip_prefix, details_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      newId("aud"),
      instantToDb(this.#clock.now()),
      userId,
      kind,
      client.ipPrefix ?? null,
      JSON.stringify(details),
    );
  }
}

/**
 * The name the client gave, then the provider's. With neither, no name is
 * stored and the client shows a catalog placeholder and asks for one.
 */
function nameFor(
  identity: VerifiedIdentity,
  input: SocialSignInInput,
): { displayName?: string } {
  for (const candidate of [input.displayName, identity.name]) {
    if (candidate === undefined) continue;
    try {
      return { displayName: normalizeDisplayName(candidate) };
    } catch {
      // Not a usable name. Try the next one.
    }
  }
  return {};
}
