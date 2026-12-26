// Sessions (05 §5.4): one per install, with an opaque access token (15 minutes)
// and a refresh token (60 days sliding, 180 days at most) that is rotated on
// every use. Presenting a refresh token that was already rotated revokes the
// session. Revocation takes effect on the next request, because every request
// is checked against the `sessions` row.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { type Platform, STEP_UP_MAX_AGE, type StepUpMethod } from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import {
  clearPush,
  type PushRegistration,
  registerPush,
} from "../push/registry.ts";
import { seal, unseal } from "./seal.ts";
import {
  constantTimeEqual,
  formatToken,
  hashSecret,
  newId,
  newSecret,
  NO_HASH,
  parseToken,
} from "./tokens.ts";

const hours = (n: number) => Temporal.Duration.from({ hours: n });

export const ACCESS_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 15,
});
/** Counted from the last refresh. */
export const REFRESH_TTL: Temporal.Duration = hours(60 * 24);
/** Counted from sign-in. A session never lives longer. */
export const SESSION_MAX_AGE: Temporal.Duration = hours(180 * 24);
/** How long a passkey or email-code sign-in counts as fresh (05 §5.4). */
export const STEP_UP_WINDOW: Temporal.Duration = Temporal.Duration.from(
  STEP_UP_MAX_AGE,
);
/** The admin CLI session lives this long. It cannot be refreshed. */
export const ADMIN_SESSION_TTL: Temporal.Duration = hours(4);
/** A retry with the same idempotency key gets the same answer this long. */
export const REPLAY_WINDOW: Temporal.Duration = Temporal.Duration.from({
  minutes: 2,
});
/**
 * A rotated refresh token can be presented once more for this long and gets
 * the same new tokens. It covers a refresh that a navigation cancelled or
 * whose response was lost, where the next try is a page load or a retry away.
 * It stays short because anyone holding the old token gets the new tokens
 * in this window.
 */
export const REFRESH_GRACE: Temporal.Duration = Temporal.Duration.from({
  seconds: 15,
});
/** Authenticates the sealed answer given during the grace. */
const GRACE_AAD = "grace";
/** Rotated refresh hashes older than this are forgotten. */
const HISTORY_KEEP = hours(30 * 24);

const DEVICE_ID = /^dev_[A-Za-z0-9_-]{22}$/;

/** The install that signs in. */
export interface DeviceInfo {
  /**
   * The id from an earlier sign-in on this install. It is used only if that
   * device belongs to the same user. Otherwise the server makes a new id.
   */
  deviceId?: string;
  platform: Platform;
  nativeBuild?: string;
  bridgeVersion?: string;
  bundleId?: string;
  locale?: string;
}

/** What the request tells about the client. Stored on the session for the audit. */
export interface ClientInfo {
  /** An IPv4 /24 or IPv6 /48, never a full address. */
  ipPrefix?: string;
  /** A short summary such as `Safari 26 on iOS`, never the raw header. */
  userAgentSummary?: string;
}

/** Tokens are in here, so never log this. */
export interface IssuedSession {
  sessionId: string;
  userId: string;
  deviceId: string;
  accessToken: string;
  accessExpiresAt: Temporal.Instant;
  refreshToken: string;
  refreshExpiresAt: Temporal.Instant;
}

export interface AccessGrant {
  sessionId: string;
  userId: string;
  deviceId: string | null;
  emailVerified: boolean;
  /** `admin` is the session of the admin CLI: admin routes only. */
  scope: "user" | "admin";
  /** The last passkey or email-code sign-in of this session. */
  strongAuthAt: Temporal.Instant | null;
  /** When this access token stops being valid. */
  accessExpiresAt: Temporal.Instant;
}

/** An admin CLI session. It has an access token and no refresh token. */
export interface IssuedAdminSession {
  sessionId: string;
  userId: string;
  accessToken: string;
  accessExpiresAt: Temporal.Instant;
}

export type RevokeReason =
  | "logout"
  | "device_revoked"
  | "refresh_reuse"
  | "replaced"
  | "account"
  | "admin_logout"
  | "admin_disabled";

export interface RevokedSession {
  sessionId: string;
  userId: string;
  deviceId: string | null;
  reason: RevokeReason;
}

/** Called after a session was revoked, for example to close its sockets. */
export type RevokeListener = (revoked: RevokedSession) => void;

export interface DeviceSummary {
  deviceId: string;
  platform: Platform;
  nativeBuild: string | null;
  signedInAt: Temporal.Instant;
  lastSeenAt: Temporal.Instant | null;
  pushRegistered: boolean;
}

export class SessionError extends Error {
  constructor(readonly code: "user_not_found") {
    super(code);
    this.name = "SessionError";
  }
}

interface SessionRow {
  id: string;
  user_id: string;
  device_id: string | null;
  refresh_hash: string;
  refresh_family: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  access_hash: string | null;
  access_expires_at: string | null;
  verified_at: string | null;
  deleted_at: string | null;
  scope: "user" | "admin";
  strong_auth_at: string | null;
}

const SESSION_SELECT = `
  SELECT s.id, s.user_id, s.device_id, s.refresh_hash, s.refresh_family,
         s.created_at, s.expires_at, s.revoked_at, s.access_hash,
         s.access_expires_at, s.scope, s.strong_auth_at, u.verified_at,
         u.deleted_at
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = ?`;

function earlier(a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(a, b) <= 0 ? a : b;
}

export class SessionService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #listeners = new Set<RevokeListener>();

  constructor(
    options: { db: DatabaseSync; clock: Clock; logger?: Logger },
  ) {
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
  }

  /** Runs `listener` after each revocation. Returns a function that removes it. */
  onRevoked(listener: RevokeListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Starts a session for a user who has just proved who they are. The sign-in
   * methods (AUTH-02, AUTH-03) call this and nothing else makes sessions. A
   * device that already has a session here is signed out of it first.
   *
   * `strongAuth` names the passkey or email code that was just checked. The
   * session then counts as freshly authenticated (step-up). Social sign-in
   * passes nothing.
   */
  async createSession(
    userId: string,
    device: DeviceInfo,
    client: ClientInfo = {},
    strongAuth?: StepUpMethod,
  ): Promise<IssuedSession> {
    const sessionId = newId("ses");
    const accessSecret = newSecret();
    const refreshSecret = newSecret();
    const [accessHash, refreshHash] = await Promise.all([
      hashSecret(accessSecret),
      hashSecret(refreshSecret),
    ]);
    const now = this.#clock.now();
    const accessExpiresAt = now.add(ACCESS_TTL);
    const refreshExpiresAt = now.add(REFRESH_TTL);
    const at = instantToDb(now);
    const replaced: RevokedSession[] = [];

    const deviceId = transaction(this.#db, () => {
      const user = this.#db.prepare(
        "SELECT deleted_at FROM users WHERE id = ?",
      ).get(userId) as { deleted_at: string | null } | undefined;
      if (user === undefined || user.deleted_at !== null) {
        throw new SessionError("user_not_found");
      }

      let id = device.deviceId;
      const known = id !== undefined && DEVICE_ID.test(id)
        ? this.#db.prepare("SELECT user_id, platform FROM devices WHERE id = ?")
          .get(id) as { user_id: string; platform: string } | undefined
        : undefined;
      if (
        id !== undefined && known?.user_id === userId &&
        known.platform === device.platform
      ) {
        this.#db.prepare(
          `UPDATE devices SET native_build = COALESCE(?, native_build),
             bridge_version = COALESCE(?, bridge_version),
             bundle_id = COALESCE(?, bundle_id),
             locale = COALESCE(?, locale), last_seen_at = ?
           WHERE id = ?`,
        ).run(
          device.nativeBuild ?? null,
          device.bridgeVersion ?? null,
          device.bundleId ?? null,
          device.locale ?? null,
          at,
          id,
        );
        // One session per install. Its push token stays: it is the same install.
        replaced.push(
          ...this.#revokeWhere(
            "device_id = ?",
            [id],
            "replaced",
            now,
            false,
          ),
        );
      } else {
        id = newId("dev");
        this.#db.prepare(
          `INSERT INTO devices (id, user_id, platform, native_build,
             bridge_version, bundle_id, locale, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          userId,
          device.platform,
          device.nativeBuild ?? null,
          device.bridgeVersion ?? null,
          device.bundleId ?? null,
          device.locale ?? null,
          at,
        );
      }

      this.#db.prepare(
        `INSERT INTO sessions (id, user_id, device_id, refresh_hash,
           refresh_family, created_at, last_used_at, expires_at, ip_prefix,
           user_agent_summary, access_hash, access_expires_at,
           strong_auth_at, strong_auth_method)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        sessionId,
        userId,
        id!,
        refreshHash,
        sessionId,
        at,
        at,
        instantToDb(refreshExpiresAt),
        client.ipPrefix ?? null,
        client.userAgentSummary?.slice(0, 200) ?? null,
        accessHash,
        instantToDb(accessExpiresAt),
        strongAuth === undefined ? null : at,
        strongAuth ?? null,
      );
      this.#audit(now, userId, "session.created", client, {
        sessionId,
        deviceId: id!,
        platform: device.platform,
      });
      return id!;
    });

    this.#logger?.info("auth.session_created", {
      userId,
      sessionId,
      deviceId,
      platform: device.platform,
    });
    this.#notify(replaced);
    return {
      sessionId,
      userId,
      deviceId,
      accessToken: formatToken("access", sessionId, accessSecret),
      accessExpiresAt,
      refreshToken: formatToken("refresh", sessionId, refreshSecret),
      refreshExpiresAt,
    };
  }

  /**
   * The session behind an access token, or `null`. Never throws for a bad
   * token. The secret is compared as a hash, in constant time, and a session
   * that does not exist costs the same comparison as one that does.
   */
  async authenticateAccess(token: string): Promise<AccessGrant | null> {
    const parsed = parseToken("access", token);
    if (parsed === null) return null;
    const presented = await hashSecret(parsed.secret);
    const row = this.#db.prepare(SESSION_SELECT).get(parsed.sessionId) as
      | SessionRow
      | undefined;
    const match = constantTimeEqual(row?.access_hash ?? NO_HASH, presented);
    if (row === undefined || !match || row.access_hash === null) return null;
    if (row.revoked_at !== null || row.deleted_at !== null) return null;
    const now = this.#clock.now();
    if (
      row.access_expires_at === null ||
      Temporal.Instant.compare(instantFromDb(row.access_expires_at), now) <=
        0 ||
      Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0
    ) {
      return null;
    }
    return {
      sessionId: row.id,
      userId: row.user_id,
      deviceId: row.device_id,
      emailVerified: row.verified_at !== null,
      scope: row.scope,
      strongAuthAt: row.strong_auth_at === null
        ? null
        : instantFromDb(row.strong_auth_at),
      accessExpiresAt: earlier(
        instantFromDb(row.access_expires_at),
        instantFromDb(row.expires_at),
      ),
    };
  }

  /** Whether the session still exists: not revoked, not expired, its account not deleted. */
  isActive(sessionId: string): boolean {
    const row = this.#db.prepare(SESSION_SELECT).get(sessionId) as
      | SessionRow
      | undefined;
    if (
      row === undefined || row.revoked_at !== null || row.deleted_at !== null
    ) {
      return false;
    }
    return Temporal.Instant.compare(
      instantFromDb(row.expires_at),
      this.#clock.now(),
    ) > 0;
  }

  /**
   * Notes that the session just proved who it is with a passkey or an email
   * code. Returns until when that counts, or `null` if the session is gone
   * or is not a plain user session of this user.
   */
  recordStrongAuth(
    sessionId: string,
    userId: string,
    method: StepUpMethod,
  ): Temporal.Instant | null {
    const now = this.#clock.now();
    const changed = this.#db.prepare(
      `UPDATE sessions SET strong_auth_at = ?, strong_auth_method = ?
       WHERE id = ? AND user_id = ? AND scope = 'user' AND revoked_at IS NULL`,
    ).run(instantToDb(now), method, sessionId, userId);
    if (changed.changes !== 1) return null;
    this.#audit(now, userId, "session.step_up", {}, { sessionId, method });
    return now.add(STEP_UP_WINDOW);
  }

  /**
   * Starts the session of an approved admin CLI. It reaches admin routes
   * only, has no device and no refresh token, and ends after
   * `ADMIN_SESSION_TTL`. The caller has checked that the user is an active
   * admin and that the approval was a step-up.
   */
  async createAdminSession(userId: string): Promise<IssuedAdminSession> {
    const sessionId = newId("ses");
    const accessSecret = newSecret();
    // Nobody knows this secret, so the refresh token cannot be formed.
    const [accessHash, refreshHash] = await Promise.all([
      hashSecret(accessSecret),
      hashSecret(newSecret()),
    ]);
    const now = this.#clock.now();
    const at = instantToDb(now);
    const expiresAt = now.add(ADMIN_SESSION_TTL);
    transaction(this.#db, () => {
      const user = this.#db.prepare(
        "SELECT deleted_at FROM users WHERE id = ?",
      ).get(userId) as { deleted_at: string | null } | undefined;
      if (user === undefined || user.deleted_at !== null) {
        throw new SessionError("user_not_found");
      }
      this.#db.prepare(
        `INSERT INTO sessions (id, user_id, device_id, refresh_hash,
           refresh_family, created_at, last_used_at, expires_at, access_hash,
           access_expires_at, scope)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'admin')`,
      ).run(
        sessionId,
        userId,
        refreshHash,
        sessionId,
        at,
        at,
        instantToDb(expiresAt),
        accessHash,
        instantToDb(expiresAt),
      );
      this.#audit(now, userId, "session.created", {}, {
        sessionId,
        scope: "admin",
      });
    });
    return {
      sessionId,
      userId,
      accessToken: formatToken("access", sessionId, accessSecret),
      accessExpiresAt: expiresAt,
    };
  }

  /** Ends the admin CLI sessions of a user (all, or just one). */
  revokeAdminSessions(
    userId: string,
    reason: "admin_logout" | "admin_disabled",
    sessionId?: string,
  ): number {
    const now = this.#clock.now();
    const revoked = transaction(this.#db, () =>
      this.#revokeWhere(
        "user_id = ? AND scope = 'admin' AND id = COALESCE(?, id)",
        [userId, sessionId ?? null],
        reason,
        now,
        false,
      ));
    this.#notify(revoked);
    return revoked.length;
  }

  /**
   * Trades a refresh token for a new pair. The old refresh token stops working.
   * Returns `null` if the token is unknown, expired or revoked.
   *
   * `key` is the client's idempotency key. For two minutes after a rotation,
   * the same old token with the same key gets the same answer again (the
   * response may have been lost). Without a matching key, the old token still
   * gets the same answer once, for `REFRESH_GRACE` after the rotation, as long
   * as the answer is still the newest pair: a cancelled request has no way to
   * repeat its key. Any other use of an old token is reuse and revokes the
   * session: either the client or a thief holds the newer token, and the
   * server can't tell which.
   */
  async refresh(
    refreshToken: string,
    client: ClientInfo = {},
    key?: string,
  ): Promise<IssuedSession | null> {
    const parsed = parseToken("refresh", refreshToken);
    if (parsed === null) return null;
    const presented = await hashSecret(parsed.secret);
    const accessSecret = newSecret();
    const refreshSecret = newSecret();
    const [accessHash, refreshHash] = await Promise.all([
      hashSecret(accessSecret),
      hashSecret(refreshSecret),
    ]);
    const keyHash = key === undefined ? null : await hashSecret(key);
    const accessToken = formatToken("access", parsed.sessionId, accessSecret);
    const newRefreshToken = formatToken(
      "refresh",
      parsed.sessionId,
      refreshSecret,
    );
    const sealed = key === undefined ? null : await seal(
      parsed.secret,
      parsed.sessionId,
      key,
      JSON.stringify({ accessToken, refreshToken: newRefreshToken }),
    );
    const graceSealed = await seal(
      parsed.secret,
      parsed.sessionId,
      GRACE_AAD,
      JSON.stringify({ accessToken, refreshToken: newRefreshToken }),
    );
    const now = this.#clock.now();
    const at = instantToDb(now);
    const accessExpiresAt = now.add(ACCESS_TTL);
    const revoked: RevokedSession[] = [];

    interface Replay {
      sealed: string;
      /** What the sealed answer is bound to: the key, or the grace. */
      aad: string;
      accessExpiresAt: string;
      refreshExpiresAt: string;
      sessionId: string;
      userId: string;
      deviceId: string;
    }
    const outcome = transaction(this.#db, (): IssuedSession | Replay | null => {
      const row = this.#db.prepare(SESSION_SELECT).get(parsed.sessionId) as
        | SessionRow
        | undefined;
      const current = constantTimeEqual(
        row?.refresh_hash ?? NO_HASH,
        presented,
      );
      if (row === undefined || row.revoked_at !== null) return null;
      if (!current) {
        const old = this.#db.prepare(
          `SELECT replay_key_hash, replay_until, replay_sealed, replay_next_hash,
                  replay_access_expires_at, replay_refresh_expires_at,
                  grace_until, grace_sealed, grace_next_hash
           FROM session_refresh_history WHERE session_id = ? AND hash = ?`,
        ).get(row.id, presented) as {
          replay_key_hash: string | null;
          replay_until: string | null;
          replay_sealed: string | null;
          replay_next_hash: string | null;
          replay_access_expires_at: string | null;
          replay_refresh_expires_at: string | null;
          grace_until: string | null;
          grace_sealed: string | null;
          grace_next_hash: string | null;
        } | undefined;
        if (old === undefined) return null;
        if (
          keyHash !== null && old.replay_key_hash !== null &&
          constantTimeEqual(old.replay_key_hash, keyHash) &&
          old.replay_until !== null &&
          Temporal.Instant.compare(instantFromDb(old.replay_until), now) > 0 &&
          old.replay_sealed !== null && old.replay_next_hash !== null &&
          old.replay_access_expires_at !== null &&
          old.replay_refresh_expires_at !== null &&
          row.device_id !== null
        ) {
          // A retry of a request that was answered. If the client has moved
          // on to newer tokens, the answer is stale and nothing is returned.
          if (!constantTimeEqual(row.refresh_hash, old.replay_next_hash)) {
            return null;
          }
          return {
            sealed: old.replay_sealed,
            aad: key!,
            accessExpiresAt: old.replay_access_expires_at,
            refreshExpiresAt: old.replay_refresh_expires_at,
            sessionId: row.id,
            userId: row.user_id,
            deviceId: row.device_id,
          };
        }
        if (
          old.grace_until !== null && old.grace_sealed !== null &&
          old.grace_next_hash !== null && row.device_id !== null &&
          row.access_expires_at !== null &&
          Temporal.Instant.compare(instantFromDb(old.grace_until), now) > 0
        ) {
          // The first repeat inside the grace uses it up, so a second repeat
          // is reuse.
          this.#db.prepare(
            `UPDATE session_refresh_history SET grace_until = NULL,
               grace_sealed = NULL, grace_next_hash = NULL
             WHERE session_id = ? AND hash = ?`,
          ).run(row.id, presented);
          // If the client already moved on to newer tokens, the holder of the
          // old token is not that client: reuse.
          if (constantTimeEqual(row.refresh_hash, old.grace_next_hash)) {
            return {
              sealed: old.grace_sealed,
              aad: GRACE_AAD,
              accessExpiresAt: row.access_expires_at,
              refreshExpiresAt: row.expires_at,
              sessionId: row.id,
              userId: row.user_id,
              deviceId: row.device_id,
            };
          }
        }
        revoked.push(
          ...this.#revokeWhere(
            "refresh_family = ?",
            [row.refresh_family],
            "refresh_reuse",
            now,
            true,
          ),
        );
        this.#audit(now, row.user_id, "session.refresh_reuse", client, {
          sessionId: row.id,
        });
        this.#logger?.warn("auth.refresh_reuse", {
          userId: row.user_id,
          sessionId: row.id,
        });
        return null;
      }
      const expiresAt = instantFromDb(row.expires_at);
      if (
        Temporal.Instant.compare(expiresAt, now) <= 0 ||
        row.deleted_at !== null || row.device_id === null
      ) {
        return null;
      }

      const hardLimit = instantFromDb(row.created_at).add(SESSION_MAX_AGE);
      const newExpiry = earlier(now.add(REFRESH_TTL), hardLimit);
      const replayed = keyHash !== null && sealed !== null;
      this.#db.prepare(
        `INSERT OR IGNORE INTO session_refresh_history (session_id, hash,
           rotated_at, replay_key_hash, replay_until, replay_sealed,
           replay_next_hash, replay_access_expires_at, replay_refresh_expires_at,
           grace_until, grace_sealed, grace_next_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        row.id,
        row.refresh_hash,
        at,
        replayed ? keyHash : null,
        replayed ? instantToDb(now.add(REPLAY_WINDOW)) : null,
        replayed ? sealed : null,
        replayed ? refreshHash : null,
        replayed ? instantToDb(accessExpiresAt) : null,
        replayed ? instantToDb(newExpiry) : null,
        instantToDb(now.add(REFRESH_GRACE)),
        graceSealed,
        refreshHash,
      );
      this.#db.prepare(
        "DELETE FROM session_refresh_history WHERE session_id = ? AND rotated_at < ?",
      ).run(row.id, instantToDb(now.subtract(HISTORY_KEEP)));
      // Sealed answers are gone after the window, for every session.
      this.#db.prepare(
        `UPDATE session_refresh_history SET replay_key_hash = NULL,
           replay_until = NULL, replay_sealed = NULL, replay_next_hash = NULL,
           replay_access_expires_at = NULL, replay_refresh_expires_at = NULL
         WHERE replay_until IS NOT NULL AND replay_until <= ?`,
      ).run(at);
      this.#db.prepare(
        `UPDATE session_refresh_history SET grace_until = NULL,
           grace_sealed = NULL, grace_next_hash = NULL
         WHERE grace_until IS NOT NULL AND grace_until <= ?`,
      ).run(at);
      this.#db.prepare(
        `UPDATE sessions SET refresh_hash = ?, access_hash = ?,
           access_expires_at = ?, last_used_at = ?, expires_at = ?
         WHERE id = ?`,
      ).run(
        refreshHash,
        accessHash,
        instantToDb(accessExpiresAt),
        at,
        instantToDb(newExpiry),
        row.id,
      );
      this.#db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(
        at,
        row.device_id,
      );
      return {
        sessionId: row.id,
        userId: row.user_id,
        deviceId: row.device_id,
        accessToken,
        accessExpiresAt,
        refreshToken: newRefreshToken,
        refreshExpiresAt: newExpiry,
      };
    });

    this.#notify(revoked);
    if (outcome === null) return null;
    if (!("sealed" in outcome)) return outcome;
    const plain = await unseal(
      parsed.secret,
      outcome.sessionId,
      outcome.aad,
      outcome.sealed,
    );
    if (plain === null) return null;
    const tokens = JSON.parse(plain) as {
      accessToken: string;
      refreshToken: string;
    };
    return {
      sessionId: outcome.sessionId,
      userId: outcome.userId,
      deviceId: outcome.deviceId,
      accessToken: tokens.accessToken,
      accessExpiresAt: instantFromDb(outcome.accessExpiresAt),
      refreshToken: tokens.refreshToken,
      refreshExpiresAt: instantFromDb(outcome.refreshExpiresAt),
    };
  }

  /**
   * Ends the session of a refresh token, current or already rotated. Does
   * nothing for a token that is not one, so the answer reveals nothing.
   */
  async logout(refreshToken: string): Promise<void> {
    const parsed = parseToken("refresh", refreshToken);
    if (parsed === null) return;
    const presented = await hashSecret(parsed.secret);
    const now = this.#clock.now();
    const revoked = transaction(this.#db, () => {
      const row = this.#db.prepare(SESSION_SELECT).get(parsed.sessionId) as
        | SessionRow
        | undefined;
      if (row === undefined) return [];
      const current = constantTimeEqual(row.refresh_hash, presented);
      const old = !current && this.#db.prepare(
            "SELECT 1 FROM session_refresh_history WHERE session_id = ? AND hash = ?",
          ).get(row.id, presented) !== undefined;
      if (!current && !old) return [];
      return this.#revokeWhere("id = ?", [row.id], "logout", now, true);
    });
    this.#notify(revoked);
  }

  /**
   * Signs a device out of every session it has and forgets its push token.
   * Returns `false` if the user has no such device with an active session.
   */
  revokeDevice(userId: string, deviceId: string): boolean {
    const now = this.#clock.now();
    const revoked = transaction(this.#db, () =>
      this.#revokeWhere(
        "user_id = ? AND device_id = ?",
        [userId, deviceId],
        "device_revoked",
        now,
        true,
      ));
    this.#notify(revoked);
    return revoked.length > 0;
  }

  /** Signs a user out everywhere, optionally keeping one session. */
  revokeAll(
    userId: string,
    options: { except?: string; reason?: RevokeReason } = {},
  ): number {
    const now = this.#clock.now();
    const revoked = transaction(this.#db, () =>
      this.#revokeWhere(
        "user_id = ? AND id <> ?",
        [userId, options.except ?? ""],
        options.reason ?? "account",
        now,
        true,
      ));
    this.#notify(revoked);
    return revoked.length;
  }

  /** Devices of a user with an active session, ordered by id. */
  listDevices(
    userId: string,
    page: { cursor?: string | undefined; limit: number },
  ): { items: DeviceSummary[]; nextCursor: string | null } {
    const now = instantToDb(this.#clock.now());
    const rows = this.#db.prepare(
      `SELECT d.id, d.platform, d.native_build, d.last_seen_at,
              (d.push_token IS NOT NULL OR d.web_push_endpoint IS NOT NULL) AS push,
              MAX(s.created_at) AS signed_in_at
       FROM devices d
       JOIN sessions s ON s.device_id = d.id AND s.revoked_at IS NULL
         AND s.expires_at > ?
       WHERE d.user_id = ? AND d.id > ?
       GROUP BY d.id ORDER BY d.id LIMIT ?`,
    ).all(now, userId, page.cursor ?? "", page.limit + 1) as unknown as {
      id: string;
      platform: Platform;
      native_build: string | null;
      last_seen_at: string | null;
      push: number;
      signed_in_at: string;
    }[];
    const more = rows.length > page.limit;
    const items = rows.slice(0, page.limit).map((r) => ({
      deviceId: r.id,
      platform: r.platform,
      nativeBuild: r.native_build,
      signedInAt: instantFromDb(r.signed_in_at),
      lastSeenAt: r.last_seen_at === null
        ? null
        : instantFromDb(r.last_seen_at),
      pushRegistered: r.push === 1,
    }));
    return {
      items,
      nextCursor: more ? items[items.length - 1]!.deviceId : null,
    };
  }

  /**
   * Stores the push token of a device (`PUT /v1/me/devices/{id}/push`). Returns
   * `false` if the user has no such device. Throws `PushRegistrationError` for
   * a registration that is invalid or doesn't fit the device.
   */
  registerPush(
    userId: string,
    deviceId: string,
    registration: PushRegistration,
  ): boolean {
    return registerPush(this.#db, {
      userId,
      deviceId,
      registration,
      now: this.#clock.now(),
    });
  }

  /** Revokes the active sessions matching `where`. Must run in a transaction. */
  #revokeWhere(
    where: string,
    params: (string | number | null)[],
    reason: RevokeReason,
    now: Temporal.Instant,
    forgetPush: boolean,
  ): RevokedSession[] {
    const at = instantToDb(now);
    const rows = this.#db.prepare(
      `SELECT id, user_id, device_id FROM sessions
       WHERE revoked_at IS NULL AND ${where}`,
    ).all(...params) as unknown as {
      id: string;
      user_id: string;
      device_id: string | null;
    }[];
    const revoked: RevokedSession[] = [];
    for (const row of rows) {
      this.#db.prepare(
        `UPDATE sessions SET revoked_at = ?, access_hash = NULL,
           access_expires_at = NULL WHERE id = ?`,
      ).run(at, row.id);
      revoked.push({
        sessionId: row.id,
        userId: row.user_id,
        deviceId: row.device_id,
        reason,
      });
      this.#audit(now, row.user_id, "session.revoked", {}, {
        sessionId: row.id,
        reason,
      });
    }
    if (forgetPush) {
      const devices = new Set(
        revoked.flatMap((r) => r.deviceId === null ? [] : [r.deviceId]),
      );
      for (const deviceId of devices) {
        const live = this.#db.prepare(
          "SELECT 1 FROM sessions WHERE device_id = ? AND revoked_at IS NULL",
        ).get(deviceId);
        if (live === undefined) clearPush(this.#db, deviceId);
      }
    }
    return revoked;
  }

  #notify(revoked: readonly RevokedSession[]): void {
    for (const r of revoked) {
      this.#logger?.info("auth.session_revoked", {
        userId: r.userId,
        sessionId: r.sessionId,
        reason: r.reason,
      });
      for (const listener of this.#listeners) {
        try {
          listener(r);
        } catch {
          // A failing listener must not undo a revocation.
        }
      }
    }
  }

  /** `details` must not hold tokens or secrets of any kind. */
  #audit(
    now: Temporal.Instant,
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
      instantToDb(now),
      userId,
      kind,
      client.ipPrefix ?? null,
      JSON.stringify(details),
    );
  }
}
