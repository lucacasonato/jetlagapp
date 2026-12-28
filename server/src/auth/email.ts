// Email sign-in (05 §5.3, §5.5): a 6-digit code and a magic link that belong
// to one challenge. Either one signs the user in, once. The code lasts 10
// minutes and allows 5 tries. The link lasts 15 minutes and carries a 256-bit
// token. Both are stored as HMACs and compared in constant time.
//
// New and known addresses take the same path: a challenge row and an email.
// Whether an account exists shows only when the challenge is verified.
//
// A send also needs a proof (proof of work on the web, device attestation on
// native) and passes the global circuit breaker (`send-guard.ts`, SEC-02).
import type { DatabaseSync } from "node:sqlite";
import type { SendProof } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import type { Mailer } from "../drivers/mailer.ts";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import type { AccountService } from "./accounts.ts";
import { writeAudit } from "./audit.ts";
import type { KeyedHasher } from "./keyed.ts";
import type { Bucket, RateWindows } from "./rate.ts";
import type {
  ClientPlatform,
  IssuedChallenge,
  SendGuard,
} from "./send-guard.ts";
import type {
  ClientInfo,
  DeviceInfo,
  IssuedSession,
  SessionService,
} from "./sessions.ts";
import { renderSigninMail, resolveMailLocale } from "./mail.ts";
import { constantTimeEqual, newId, newSecret } from "./tokens.ts";

export const CODE_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 10,
});
export const LINK_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 15,
});
export const CODE_ATTEMPTS = 5;
/** Path of the page that a magic link opens, below the web origin. */
export const LINK_PATH = "/auth/link/";

const minutes = (n: number) => Temporal.Duration.from({ minutes: n });
const hours = (n: number) => Temporal.Duration.from({ hours: n });

const CHALLENGE_ID = /^vch_[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const CODE = /^\d{6}$/;

/** A limit was hit. `retryAfter` is when the next try can work. */
export class RateLimitedError extends Error {
  constructor(readonly retryAfter: Temporal.Duration) {
    super("rate_limited");
    this.name = "RateLimitedError";
  }
}

export class SignInError extends Error {
  constructor(
    readonly code: "code_invalid" | "code_expired" | "link_invalid",
    /** For `code_invalid`: how many tries the challenge has left. */
    readonly attemptsLeft?: number,
  ) {
    super(code);
    this.name = "SignInError";
  }
}

/** The mailer failed. The challenge was removed. */
export class MailFailedError extends Error {
  constructor(cause: unknown) {
    super("mail_failed", { cause });
    this.name = "MailFailedError";
  }
}

export interface EmailSignInOptions {
  db: DatabaseSync;
  clock: Clock;
  logger?: Logger;
  mailer: Mailer;
  hasher: KeyedHasher;
  windows: RateWindows;
  guard: SendGuard;
  accounts: AccountService;
  sessions: SessionService;
  /** Origin of the web app. Magic links point there. */
  linkOrigin: string;
}

export interface StartInput {
  /** Any case. Checked for shape by the route. */
  email: string;
  locale?: string | undefined;
  deviceId?: string | undefined;
  ipPrefix: string | null;
  /** What kind of client asks: the kind of proof depends on it. */
  platform: ClientPlatform;
  proof?: SendProof | undefined;
  /**
   * The request comes from the e2e harness on a local stack
   * (`Config.e2eRateLimitBypass`): no send limit counts it. The proof of work
   * is still checked and single use.
   */
  rateLimitExempt?: boolean;
}

export interface Started {
  challengeId: string;
  expiresAt: Temporal.Instant;
}

export interface VerifyInput {
  challengeId: string;
  code?: string | undefined;
  linkToken?: string | undefined;
  device: DeviceInfo;
  client: ClientInfo;
  /** As in `StartInput`: no verify limit counts it. Tries per code still do. */
  rateLimitExempt?: boolean;
}

export interface SignedInUser {
  session: IssuedSession;
  isNewUser: boolean;
  hasPasskey: boolean;
}

interface ChallengeRow {
  id: string;
  contact_normalized: string;
  code_hash: string;
  link_token_hash: string | null;
  expires_at: string;
  link_expires_at: string | null;
  attempts: number;
  consumed_at: string | null;
  locale: string | null;
}

const NO_HASH = "0".repeat(64);

/** `a@b.c` from any case, with surrounding space removed. */
export function normalizeEmail(email: string): string {
  return email.trim().normalize("NFC").toLowerCase();
}

/** 6 digits, all values equally likely. */
function randomCode(): string {
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer); while (buffer[0]! >= 4_294_000_000);
  return String(buffer[0]! % 1_000_000).padStart(6, "0");
}

export class EmailSignIn {
  readonly #o: EmailSignInOptions;

  constructor(options: EmailSignInOptions) {
    this.#o = options;
  }

  /** The challenge to answer before `start`, bound to the address. */
  challenge(email: string): Promise<IssuedChallenge> {
    return this.#o.guard.issue(normalizeEmail(email));
  }

  /** Sends a code and a link. Identical for addresses with and without an account. */
  async start(input: StartInput): Promise<Started> {
    const { db, clock, hasher, guard } = this.#o;
    const email = normalizeEmail(input.email);
    const addr = await hasher.hex("addr", email);
    const proof = await guard.verify(email, input.platform, input.proof);
    const exempt = input.rateLimitExempt === true;
    const buckets: Bucket[] = exempt ? [] : [
      [`send15:${addr}`, { count: 3, window: minutes(15) }],
      [`sendday:${addr}`, { count: 10, window: hours(24) }],
      [
        `sendip:${await hasher.hex("net", input.ipPrefix ?? "unknown")}`,
        { count: 30, window: hours(1) },
      ],
    ];
    if (!exempt && input.deviceId !== undefined) {
      buckets.push([
        `senddev:${await hasher.hex("dev", input.deviceId)}`,
        { count: 10, window: hours(1) },
      ]);
    }
    // Nothing is awaited between `admit` and the limits, so two sends with
    // one proof cannot both pass.
    buckets.push(...guard.admit(proof, input.ipPrefix, exempt));
    this.#limit(buckets, input.ipPrefix, { scope: "email_send", addr });

    const now = clock.now();
    const known = db.prepare(
      `SELECT u.locale FROM user_contacts c JOIN users u ON u.id = c.user_id
       WHERE c.kind = 'email' AND c.value_normalized = ? AND u.deleted_at IS NULL`,
    ).get(email) as { locale: string } | undefined;
    // The stored locale of a user wins over what the client sent (05 §4.3).
    const locale = known?.locale ?? input.locale ?? null;

    const challengeId = newId("vch");
    const code = randomCode();
    const linkSecret = newSecret();
    const linkToken = `${challengeId}.${linkSecret}`;
    const expiresAt = now.add(CODE_TTL);
    db.prepare(
      `INSERT INTO verification_challenges (id, purpose, channel,
         contact_normalized, code_hash, link_token_hash, requester_device_id,
         expires_at, attempts, consumed_at, created_at, link_expires_at, locale)
       VALUES (?, 'signin', 'email', ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
    ).run(
      challengeId,
      email,
      await hasher.hex("code", challengeId, code),
      await hasher.hex("link", linkToken),
      input.deviceId ?? null,
      instantToDb(expiresAt),
      instantToDb(now),
      instantToDb(now.add(LINK_TTL)),
      locale,
    );
    this.#forgetOld(now);

    const message = renderSigninMail({
      to: email,
      locale: resolveMailLocale(locale),
      code,
      linkUrl: `${this.#o.linkOrigin}${LINK_PATH}${linkToken}`,
      codeValidFor: CODE_TTL,
      linkValidFor: LINK_TTL,
    });
    try {
      await this.#o.mailer.send(message);
    } catch (error) {
      db.prepare("DELETE FROM verification_challenges WHERE id = ?").run(
        challengeId,
      );
      this.#o.logger?.error("auth.mail_failed", {
        errorName: error instanceof Error ? error.name : "unknown",
      });
      throw new MailFailedError(error);
    }
    writeAudit(db, {
      at: now,
      userId: null,
      kind: "email.code_sent",
      ipPrefix: input.ipPrefix,
      details: { addr: addr.slice(0, 16), challengeId },
    });
    this.#o.logger?.info("auth.code_sent", { challengeId });
    return { challengeId, expiresAt };
  }

  /**
   * The challenge behind a magic link, or `null` if the link is unknown,
   * used or too old. Changes nothing: mail scanners open links.
   */
  async lookupLink(
    token: string,
    ipPrefix: string | null,
  ): Promise<{ challengeId: string } | null> {
    await this.#limitVerify(ipPrefix);
    const parsed = parseLinkToken(token);
    if (parsed === null) return null;
    const row = this.#row(parsed.challengeId);
    const match = await this.#linkMatches(row, token);
    const now = this.#o.clock.now();
    if (
      row === undefined || !match || row.consumed_at !== null ||
      row.link_expires_at === null ||
      Temporal.Instant.compare(instantFromDb(row.link_expires_at), now) <= 0
    ) {
      return null;
    }
    return { challengeId: row.id };
  }

  /** Checks the code or link token and signs the user in. */
  async verify(
    input: VerifyInput,
    ipPrefix: string | null,
  ): Promise<SignedInUser> {
    const { db, clock } = this.#o;
    const { row, now } = await this.#redeem(
      input,
      ipPrefix,
      undefined,
      input.rateLimitExempt === true,
    );

    // Consume and find or create the user in one step. If another request
    // got there first, the update changes no row and this one fails.
    const user = transaction(db, () => {
      const consumed = db.prepare(
        `UPDATE verification_challenges SET consumed_at = ?
         WHERE id = ? AND consumed_at IS NULL`,
      ).run(instantToDb(now), row.id);
      if (consumed.changes !== 1) return null;
      return this.#userFor(row, now, ipPrefix);
    });
    if (user === null) throw new SignInError("code_expired");

    const session = await this.#o.sessions.createSession(
      user.userId,
      input.device,
      input.client,
      "email",
    );
    const passkeys = db.prepare(
      "SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?",
    ).get(user.userId) as { n: number };
    writeAudit(db, {
      at: clock.now(),
      userId: user.userId,
      kind: "email.verified",
      ipPrefix,
      details: { via: input.code !== undefined ? "code" : "link" },
    });
    this.#o.logger?.info("auth.sign_in", {
      userId: user.userId,
      method: input.code !== undefined ? "email_code" : "email_link",
      isNewUser: user.isNew,
    });
    return {
      session,
      isNewUser: user.isNew,
      hasPasskey: passkeys.n > 0,
    };
  }

  /**
   * Step-up: checks the code or link token of a challenge for an address of
   * the signed-in user and marks the session as freshly authenticated.
   * Returns until when that counts. A challenge for any other address fails
   * like an unknown one and is left alone.
   */
  async stepUp(
    input: {
      challengeId: string;
      code?: string | undefined;
      linkToken?: string | undefined;
      userId: string;
      sessionId: string;
    },
    ipPrefix: string | null,
  ): Promise<Temporal.Instant> {
    const { db } = this.#o;
    const { row, now } = await this.#redeem(input, ipPrefix, input.userId);
    const consumed = db.prepare(
      `UPDATE verification_challenges SET consumed_at = ?
       WHERE id = ? AND consumed_at IS NULL`,
    ).run(instantToDb(now), row.id);
    if (consumed.changes !== 1) throw new SignInError("code_expired");
    const validUntil = this.#o.sessions.recordStrongAuth(
      input.sessionId,
      input.userId,
      "email",
    );
    if (validUntil === null) throw new SignInError("code_expired");
    writeAudit(db, {
      at: now,
      userId: input.userId,
      kind: "email.step_up",
      ipPrefix,
      details: { via: input.code !== undefined ? "code" : "link" },
    });
    return validUntil;
  }

  /**
   * Applies the limits and checks the code or link token of a challenge,
   * without consuming it. With `onlyUser`, the challenge must be for a
   * verified address of that user.
   */
  async #redeem(
    input: {
      challengeId: string;
      code?: string | undefined;
      linkToken?: string | undefined;
    },
    ipPrefix: string | null,
    onlyUser?: string,
    rateLimitExempt = false,
  ): Promise<{ row: ChallengeRow; now: Temporal.Instant }> {
    const { db, clock, hasher } = this.#o;
    if (!rateLimitExempt) await this.#limitVerify(ipPrefix);
    if (!CHALLENGE_ID.test(input.challengeId)) {
      throw new SignInError("code_expired");
    }
    const now = clock.now();
    let row = this.#row(input.challengeId);
    if (row === undefined) throw new SignInError("code_expired");
    if (onlyUser !== undefined) {
      const own = db.prepare(
        `SELECT 1 FROM user_contacts WHERE user_id = ? AND kind = 'email'
         AND value_normalized = ? AND verified_at IS NOT NULL`,
      ).get(onlyUser, row.contact_normalized);
      if (own === undefined) throw new SignInError("code_expired");
    }
    const addr = await hasher.hex("addr", row.contact_normalized);
    if (!rateLimitExempt) {
      this.#limit(
        [[`verifyaddr:${addr}`, { count: 10, window: hours(1) }]],
        ipPrefix,
        { scope: "email_verify", addr },
      );
    }

    if (input.code !== undefined) {
      row = await this.#checkCode(row, input.code, now, ipPrefix, addr);
    } else if (input.linkToken !== undefined) {
      const match = await this.#linkMatches(row, input.linkToken);
      if (
        !match || row.consumed_at !== null || row.link_expires_at === null ||
        Temporal.Instant.compare(instantFromDb(row.link_expires_at), now) <= 0
      ) {
        throw new SignInError("code_expired");
      }
    } else {
      throw new SignInError("code_invalid", 0);
    }
    return { row, now };
  }

  #row(id: string): ChallengeRow | undefined {
    return this.#o.db.prepare(
      `SELECT id, contact_normalized, code_hash, link_token_hash, expires_at,
              link_expires_at, attempts, consumed_at, locale
       FROM verification_challenges WHERE id = ? AND purpose = 'signin'`,
    ).get(id) as ChallengeRow | undefined;
  }

  async #linkMatches(
    row: ChallengeRow | undefined,
    token: string,
  ): Promise<boolean> {
    const presented = await this.#o.hasher.hex("link", token);
    // A row that does not exist costs the same comparison as one that does.
    return constantTimeEqual(row?.link_token_hash ?? NO_HASH, presented) &&
      row?.link_token_hash != null;
  }

  /** Counts the try, then compares. Returns the row if the code is right. */
  async #checkCode(
    row: ChallengeRow,
    code: string,
    now: Temporal.Instant,
    ipPrefix: string | null,
    addr: string,
  ): Promise<ChallengeRow> {
    const { db, hasher } = this.#o;
    // The try is counted before the comparison, so parallel guesses cannot
    // get more than five tries.
    const counted = db.prepare(
      `UPDATE verification_challenges SET attempts = attempts + 1
       WHERE id = ? AND consumed_at IS NULL AND attempts < ? AND expires_at > ?`,
    ).run(row.id, CODE_ATTEMPTS, instantToDb(now));
    if (counted.changes !== 1) {
      if (row.attempts >= CODE_ATTEMPTS && row.consumed_at === null) {
        writeAudit(db, {
          at: now,
          userId: null,
          kind: "email.locked",
          ipPrefix,
          details: { addr: addr.slice(0, 16), challengeId: row.id },
        });
      }
      throw new SignInError("code_expired");
    }
    const attempts = row.attempts + 1;
    const presented = await hasher.hex("code", row.id, code);
    const match = CODE.test(code) &&
      constantTimeEqual(row.code_hash, presented);
    if (!match) {
      const left = CODE_ATTEMPTS - attempts;
      writeAudit(db, {
        at: now,
        userId: null,
        kind: left === 0 ? "email.locked" : "email.code_wrong",
        ipPrefix,
        details: { addr: addr.slice(0, 16), challengeId: row.id },
      });
      throw new SignInError("code_invalid", left);
    }
    return { ...row, attempts };
  }

  /** The user of the verified address. Creates one for a new address. */
  #userFor(
    row: ChallengeRow,
    now: Temporal.Instant,
    ipPrefix: string | null,
  ): { userId: string; isNew: boolean } {
    const { db, accounts } = this.#o;
    const at = instantToDb(now);
    const contact = db.prepare(
      `SELECT c.id, c.user_id, c.verified_at, u.deleted_at
       FROM user_contacts c JOIN users u ON u.id = c.user_id
       WHERE c.kind = 'email' AND c.value_normalized = ?`,
    ).get(row.contact_normalized) as
      | {
        id: string;
        user_id: string;
        verified_at: string | null;
        deleted_at: string | null;
      }
      | undefined;
    if (contact !== undefined && contact.deleted_at === null) {
      if (contact.verified_at === null) {
        db.prepare("UPDATE user_contacts SET verified_at = ? WHERE id = ?")
          .run(at, contact.id);
      }
      db.prepare(
        "UPDATE users SET verified_at = COALESCE(verified_at, ?) WHERE id = ?",
      ).run(at, contact.user_id);
      return { userId: contact.user_id, isNew: false };
    }
    if (contact !== undefined) {
      // The account was deleted. The address is free again.
      db.prepare("DELETE FROM user_contacts WHERE id = ?").run(contact.id);
    }
    const locale = row.locale ?? "en";
    let userId: string;
    try {
      // No name yet: the app asks for one in the profile step.
      userId = accounts.createUser({ locale, verified: true });
    } catch {
      userId = accounts.createUser({ locale: "en", verified: true });
    }
    db.prepare(
      `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
         verified_at, is_primary) VALUES (?, ?, 'email', ?, ?, 1)`,
    ).run(newId("con"), userId, row.contact_normalized, at);
    writeAudit(db, { at: now, userId, kind: "user.created", ipPrefix });
    return { userId, isNew: true };
  }

  /** Throws `RateLimitedError` if a bucket is full. Nothing is counted then. */
  #limit(
    buckets: readonly Bucket[],
    ipPrefix: string | null,
    context: { scope: string; addr: string },
  ): void {
    const taken = this.#o.windows.take(buckets);
    if (taken.ok) return;
    writeAudit(this.#o.db, {
      at: this.#o.clock.now(),
      userId: null,
      kind: "rate_limit.hit",
      ipPrefix,
      details: { scope: context.scope, addr: context.addr.slice(0, 16) },
    });
    this.#o.logger?.warn("auth.rate_limited", { scope: context.scope });
    throw new RateLimitedError(taken.retryAfter);
  }

  async #limitVerify(ipPrefix: string | null): Promise<void> {
    const net = await this.#o.hasher.hex("net", ipPrefix ?? "unknown");
    const taken = this.#o.windows.take([
      [`verifyip:${net}`, { count: 30, window: hours(1) }],
    ]);
    if (taken.ok) return;
    this.#o.logger?.warn("auth.rate_limited", { scope: "email_verify_ip" });
    throw new RateLimitedError(taken.retryAfter);
  }

  /** Drops challenges that nothing can use any more. */
  #forgetOld(now: Temporal.Instant): void {
    const cutoff = instantToDb(now.subtract(hours(24)));
    this.#o.db.prepare(
      `DELETE FROM verification_challenges
       WHERE expires_at < ? AND COALESCE(link_expires_at, expires_at) < ?`,
    ).run(cutoff, cutoff);
  }
}

function parseLinkToken(token: string): { challengeId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [challengeId, secret] = parts as [string, string];
  if (!CHALLENGE_ID.test(challengeId) || !SECRET.test(secret)) return null;
  return { challengeId };
}
