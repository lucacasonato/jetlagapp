// Passkeys (05 §5.2, §5.3) on SimpleWebAuthn. The RP ID is the apex domain
// from the config. Credentials are discoverable (`residentKey: required`), so
// sign-in needs no username. A ceremony starts with options and a stored
// challenge. The challenge is single use and lasts five minutes.
import type { DatabaseSync } from "node:sqlite";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { Clock } from "@jetlag/time";
import { base64urlDecode } from "../drivers/push-crypto.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import type { Logger } from "../log.ts";
import type { AccountService } from "./accounts.ts";
import { writeAudit } from "./audit.ts";
import type { SignedInUser } from "./email.ts";
import type { ClientInfo, DeviceInfo, SessionService } from "./sessions.ts";
import { newId } from "./tokens.ts";

export const PASSKEY_CHALLENGE_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 5,
});

/** COSE algorithms offered: EdDSA, ES256, RS256. */
const ALGORITHMS = [-8, -7, -257];
const CHALLENGE_ID = /^pkc_[A-Za-z0-9_-]{22}$/;

export interface RelyingParty {
  /** The apex domain, such as `jetlag.example`. */
  id: string;
  name: string;
  /** Web origins, and the `android:apk-key-hash:` origins of the Android app. */
  origins: readonly string[];
}

/** The passkey or the challenge did not check out. Says no more than that. */
export class PasskeyError extends Error {
  constructor() {
    super("passkey_invalid");
    this.name = "PasskeyError";
  }
}

export interface PasskeyServiceOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger;
  accounts: AccountService;
  sessions: SessionService;
  rp: RelyingParty;
}

export interface CeremonyOptions {
  challengeId: string;
  options: Record<string, unknown>;
}

interface PasskeyRow {
  id: string;
  user_id: string;
  public_key: Uint8Array;
  sign_count: number;
  transports: string | null;
  verified_at: string | null;
  deleted_at: string | null;
}

export class PasskeyService {
  readonly #o: PasskeyServiceOptions;

  constructor(options: PasskeyServiceOptions) {
    this.#o = options;
  }

  async registrationOptions(userId: string): Promise<CeremonyOptions> {
    const { db, rp } = this.#o;
    const profile = this.#o.accounts.getProfile(userId);
    if (profile === null) throw new PasskeyError();
    const existing = db.prepare(
      "SELECT id, transports FROM passkeys WHERE user_id = ?",
    ).all(userId) as unknown as { id: string; transports: string | null }[];
    const options = await generateRegistrationOptions({
      rpName: rp.name,
      rpID: rp.id,
      userName: profile.email ?? profile.displayName ?? userId,
      userDisplayName: profile.displayName ?? profile.email ?? userId,
      userID: new TextEncoder().encode(userId),
      attestationType: "none",
      excludeCredentials: existing.map((p) => ({
        id: p.id,
        ...(p.transports === null
          ? {}
          : { transports: JSON.parse(p.transports) as string[] }),
      })),
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "preferred",
      },
      supportedAlgorithmIDs: ALGORITHMS,
    });
    const challengeId = this.#storeChallenge(
      "register",
      userId,
      options.challenge,
    );
    return {
      challengeId,
      options: options as unknown as Record<string, unknown>,
    };
  }

  async register(
    userId: string,
    input: {
      challengeId: string;
      response: Record<string, unknown>;
      name?: string | undefined;
    },
    ipPrefix: string | null,
  ): Promise<{ passkeyId: string; name: string; createdAt: Temporal.Instant }> {
    const { db, clock, rp } = this.#o;
    const challenge = this.#takeChallenge(input.challengeId, "register");
    if (challenge === null || challenge.userId !== userId) {
      throw new PasskeyError();
    }
    let info;
    try {
      info = await verifyRegistrationResponse({
        response: input.response as unknown as RegistrationResponseJSON,
        expectedChallenge: challenge.challenge,
        expectedOrigin: [...rp.origins],
        expectedRPID: rp.id,
        requireUserVerification: false,
      });
    } catch {
      throw new PasskeyError();
    }
    if (!info.verified) throw new PasskeyError();
    const { credential, aaguid, credentialDeviceType, credentialBackedUp } =
      info.registrationInfo;
    const now = clock.now();
    try {
      db.prepare(
        `INSERT INTO passkeys (id, user_id, public_key, sign_count, transports,
           aaguid, backup_eligible, backup_state, name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        credential.id,
        userId,
        credential.publicKey,
        credential.counter,
        credential.transports === undefined
          ? null
          : JSON.stringify(credential.transports),
        aaguid,
        credentialDeviceType === "multiDevice" ? 1 : 0,
        credentialBackedUp ? 1 : 0,
        (input.name ?? "").trim().normalize("NFC"),
        instantToDb(now),
      );
    } catch {
      // The credential id is already registered.
      throw new PasskeyError();
    }
    writeAudit(db, {
      at: now,
      userId,
      kind: "passkey.registered",
      ipPrefix,
      details: { passkeyId: credential.id },
    });
    this.#o.logger?.info("auth.passkey_registered", { userId });
    return {
      passkeyId: credential.id,
      name: (input.name ?? "").trim().normalize("NFC"),
      createdAt: now,
    };
  }

  async authenticationOptions(): Promise<CeremonyOptions> {
    const options = await generateAuthenticationOptions({
      rpID: this.#o.rp.id,
      userVerification: "preferred",
    });
    const challengeId = this.#storeChallenge(
      "authenticate",
      null,
      options.challenge,
    );
    return {
      challengeId,
      options: options as unknown as Record<string, unknown>,
    };
  }

  /** Signs in with a passkey assertion. The session counts as freshly authenticated. */
  async authenticate(
    input: {
      challengeId: string;
      response: Record<string, unknown>;
      device: DeviceInfo;
      client: ClientInfo;
    },
    ipPrefix: string | null,
  ): Promise<SignedInUser> {
    const { db, clock } = this.#o;
    const { userId, passkeyId } = await this.#assertion(input, ipPrefix);
    const now = clock.now();
    const session = await this.#o.sessions.createSession(
      userId,
      input.device,
      input.client,
      "passkey",
    );
    writeAudit(db, {
      at: now,
      userId,
      kind: "passkey.signed_in",
      ipPrefix,
      details: { passkeyId },
    });
    this.#o.logger?.info("auth.sign_in", {
      userId,
      method: "passkey",
      isNewUser: false,
    });
    return { session, isNewUser: false, hasPasskey: true };
  }

  /**
   * Step-up: checks an assertion of a passkey that belongs to `userId` and
   * marks the session as freshly authenticated. Returns until when that
   * counts. The options come from `authenticationOptions`.
   */
  async stepUp(
    input: {
      challengeId: string;
      response: Record<string, unknown>;
      userId: string;
      sessionId: string;
    },
    ipPrefix: string | null,
  ): Promise<Temporal.Instant> {
    const { db, clock } = this.#o;
    const { passkeyId } = await this.#assertion(input, ipPrefix, input.userId);
    const validUntil = this.#o.sessions.recordStrongAuth(
      input.sessionId,
      input.userId,
      "passkey",
    );
    if (validUntil === null) throw new PasskeyError();
    writeAudit(db, {
      at: clock.now(),
      userId: input.userId,
      kind: "passkey.step_up",
      ipPrefix,
      details: { passkeyId },
    });
    return validUntil;
  }

  /**
   * Checks the assertion against the stored passkey and counts it. With
   * `onlyUser`, a passkey of anyone else fails like an unknown one.
   */
  async #assertion(
    input: { challengeId: string; response: Record<string, unknown> },
    ipPrefix: string | null,
    onlyUser?: string,
  ): Promise<{ userId: string; passkeyId: string }> {
    const { db, clock, rp } = this.#o;
    const challenge = this.#takeChallenge(input.challengeId, "authenticate");
    const now = clock.now();
    const fail = (): never => {
      writeAudit(db, {
        at: now,
        userId: onlyUser ?? null,
        kind: "passkey.failed",
        ipPrefix,
      });
      throw new PasskeyError();
    };
    if (challenge === null) return fail();

    const response = input.response as unknown as AuthenticationResponseJSON;
    const credentialId = typeof response.id === "string" ? response.id : "";
    const row = db.prepare(
      `SELECT p.id, p.user_id, p.public_key, p.sign_count, p.transports,
              u.verified_at, u.deleted_at
       FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?`,
    ).get(credentialId) as PasskeyRow | undefined;
    if (
      row === undefined || row.deleted_at !== null ||
      row.verified_at === null ||
      (onlyUser !== undefined && row.user_id !== onlyUser)
    ) {
      return fail();
    }
    // A discoverable credential reports the user it belongs to.
    const handle = response.response?.userHandle;
    if (typeof handle === "string") {
      let owner: string;
      try {
        owner = new TextDecoder().decode(base64urlDecode(handle));
      } catch {
        return fail();
      }
      if (owner !== row.user_id) return fail();
    }

    let verified;
    try {
      verified = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge.challenge,
        expectedOrigin: [...rp.origins],
        expectedRPID: rp.id,
        credential: {
          id: row.id,
          publicKey: new Uint8Array(row.public_key),
          counter: row.sign_count,
          ...(row.transports === null
            ? {}
            : { transports: JSON.parse(row.transports) as string[] }),
        },
        requireUserVerification: false,
      });
    } catch {
      return fail();
    }
    if (!verified.verified) return fail();
    const { newCounter, credentialBackedUp } = verified.authenticationInfo;
    db.prepare(
      `UPDATE passkeys SET sign_count = ?, backup_state = ?, last_used_at = ?
       WHERE id = ?`,
    ).run(newCounter, credentialBackedUp ? 1 : 0, instantToDb(now), row.id);
    return { userId: row.user_id, passkeyId: row.id };
  }

  #storeChallenge(
    purpose: "register" | "authenticate",
    userId: string | null,
    challenge: string,
  ): string {
    const { db, clock } = this.#o;
    const now = clock.now();
    // Expired ceremonies are of no use to anyone.
    db.prepare("DELETE FROM passkey_challenges WHERE expires_at <= ?").run(
      instantToDb(now),
    );
    const id = newId("pkc");
    db.prepare(
      `INSERT INTO passkey_challenges (id, purpose, user_id, challenge, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      id,
      purpose,
      userId,
      challenge,
      instantToDb(now.add(PASSKEY_CHALLENGE_TTL)),
    );
    return id;
  }

  /** Removes the challenge and returns it, if it is of this purpose and not expired. */
  #takeChallenge(
    id: string,
    purpose: "register" | "authenticate",
  ): { challenge: string; userId: string | null } | null {
    if (!CHALLENGE_ID.test(id)) return null;
    const row = this.#o.db.prepare(
      `DELETE FROM passkey_challenges WHERE id = ?
       RETURNING purpose, user_id, challenge, expires_at`,
    ).get(id) as
      | {
        purpose: string;
        user_id: string | null;
        challenge: string;
        expires_at: string;
      }
      | undefined;
    if (row === undefined || row.purpose !== purpose) return null;
    if (
      Temporal.Instant.compare(
        instantFromDb(row.expires_at),
        this.#o.clock.now(),
      ) <= 0
    ) {
      return null;
    }
    return { challenge: row.challenge, userId: row.user_id };
  }
}
