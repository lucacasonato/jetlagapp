// Admin roles and the device-code sign-in of the admin CLI (05 §5.4, §6.6).
//
// Roles live in `admin_users`: a row per admin with the scopes it may use.
// Only rows without `disabled_at` count, and they are read on every request,
// so disabling an admin takes effect at once. Roles are created and removed
// by the operator on the server (`jetlag-server admin ...`), never over the
// API, and every change goes to `admin_audit`.
//
// The CLI signs in like a TV app (RFC 8628): it asks for a device code, shows
// the short user code, and polls. An admin who is signed in with a fresh
// passkey or email code approves the user code. The next poll trades the
// secret device code for an admin session (`SessionService.createAdminSession`).
import type { DatabaseSync } from "node:sqlite";
import { ADMIN_SCOPES, type AdminScope } from "@jetlag/api";
import type { Clock } from "@jetlag/time";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import type { Logger } from "../log.ts";
import type { AccountService } from "./accounts.ts";
import { adminAudit, adminIdOf, securityAudit } from "./audit.ts";
import { normalizeEmail } from "./email.ts";
import type { IssuedAdminSession, SessionService } from "./sessions.ts";
import { hashSecret, newId, newSecret } from "./tokens.ts";

/** A device code works this long. */
export const DEVICE_CODE_TTL: Temporal.Duration = Temporal.Duration.from({
  minutes: 10,
});
/** The CLI polls no more often than this. */
export const DEVICE_POLL_INTERVAL: Temporal.Duration = Temporal.Duration.from({
  seconds: 5,
});
/** Codes that wait for an approval at the same time. */
const MAX_PENDING = 20;

/** No vowels, so a code cannot spell a word. 20 letters, 8 of them: 34 bits. */
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
const USER_CODE_LENGTH = 8;

export type AdminErrorCode =
  | "scopes_invalid"
  | "email_invalid"
  | "user_not_found"
  | "not_admin"
  | "device_pending"
  | "device_slow_down"
  | "device_expired"
  | "device_code_invalid"
  | "too_many_pending";

export class AdminError extends Error {
  constructor(readonly code: AdminErrorCode) {
    super(code);
    this.name = "AdminError";
  }
}

export interface AdminSummary {
  adminId: string;
  userId: string;
  scopes: AdminScope[];
  createdAt: Temporal.Instant;
  disabledAt: Temporal.Instant | null;
}

export interface DeviceStart {
  deviceCode: string;
  userCode: string;
  expiresAt: Temporal.Instant;
  interval: Temporal.Duration;
}

export interface AdminToken {
  accessToken: string;
  accessExpiresAt: Temporal.Instant;
  scopes: AdminScope[];
}

/** `ABCD-EFGH` from random bytes, without modulo bias. */
function randomUserCode(): string {
  const limit = 256 - (256 % USER_CODE_ALPHABET.length);
  let code = "";
  while (code.length < USER_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < limit && code.length < USER_CODE_LENGTH) {
        code += USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length];
      }
    }
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** The letters of what a person typed, upper case, or `null` if it cannot be a code. */
export function normalizeUserCode(text: string): string | null {
  const letters = text.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.length !== USER_CODE_LENGTH) return null;
  return [...letters].every((c) => USER_CODE_ALPHABET.includes(c))
    ? letters
    : null;
}

function parseScopes(json: string): AdminScope[] {
  const value = JSON.parse(json) as unknown;
  if (!Array.isArray(value)) return [];
  return ADMIN_SCOPES.filter((scope) => value.includes(scope));
}

export class AdminService {
  readonly #db: DatabaseSync;
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;
  readonly #sessions: SessionService;
  readonly #accounts: AccountService;

  constructor(
    options: {
      db: DatabaseSync;
      clock: Clock;
      logger?: Logger;
      sessions: SessionService;
      accounts: AccountService;
    },
  ) {
    this.#accounts = options.accounts;
    this.#db = options.db;
    this.#clock = options.clock;
    this.#logger = options.logger;
    this.#sessions = options.sessions;
  }

  /** The scopes of an active admin. Empty for anyone else. */
  scopesOf(userId: string): AdminScope[] {
    const row = this.#db.prepare(
      "SELECT scopes_json FROM admin_users WHERE user_id = ? AND disabled_at IS NULL",
    ).get(userId) as { scopes_json: string } | undefined;
    return row === undefined ? [] : parseScopes(row.scopes_json);
  }

  /** The users who are active admins with this scope. */
  userIdsWith(scope: AdminScope): string[] {
    const rows = this.#db.prepare(
      "SELECT user_id, scopes_json FROM admin_users WHERE disabled_at IS NULL",
    ).all() as { user_id: string; scopes_json: string }[];
    return rows
      .filter((row) => parseScopes(row.scopes_json).includes(scope))
      .map((row) => row.user_id);
  }

  // --- roles, for the operator ---

  /**
   * Makes the user with this verified email an admin with exactly these
   * scopes, or changes the scopes of an admin, or turns a disabled admin back
   * on. The user must have signed in once, or `create` makes the account: the
   * operator vouches for the address, which counts as verified. A later email
   * sign-in with that address finds the same account.
   */
  grant(
    email: string,
    scopes: readonly string[],
    options: { create?: boolean } = {},
  ): AdminSummary {
    const valid = ADMIN_SCOPES.filter((s) => scopes.includes(s));
    if (
      valid.length === 0 || valid.length !== new Set(scopes).size
    ) {
      throw new AdminError("scopes_invalid");
    }
    const address = normalizeEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      throw new AdminError("email_invalid");
    }
    const now = this.#clock.now();
    const at = instantToDb(now);
    const summary = transaction(this.#db, () => {
      let user = this.#db.prepare(
        `SELECT u.id FROM user_contacts c JOIN users u ON u.id = c.user_id
         WHERE c.kind = 'email' AND c.value_normalized = ?
           AND c.verified_at IS NOT NULL AND u.deleted_at IS NULL`,
      ).get(address) as { id: string } | undefined;
      if (user === undefined && options.create === true) {
        // An address of a deleted account is free again.
        this.#db.prepare(
          `DELETE FROM user_contacts WHERE kind = 'email' AND value_normalized = ?
           AND user_id IN (SELECT id FROM users WHERE deleted_at IS NOT NULL)`,
        ).run(address);
        const id = this.#accounts.createUser({ locale: "en", verified: true });
        this.#db.prepare(
          `INSERT INTO user_contacts (id, user_id, kind, value_normalized,
             verified_at, is_primary) VALUES (?, ?, 'email', ?, ?, 1)`,
        ).run(newId("con"), id, address, at);
        securityAudit(this.#db, now, {
          userId: id,
          kind: "user.created",
          details: { by: "operator" },
        });
        user = { id };
      }
      if (user === undefined) throw new AdminError("user_not_found");
      const existing = this.#db.prepare(
        "SELECT id FROM admin_users WHERE user_id = ?",
      ).get(user.id) as { id: string } | undefined;
      let adminId: string;
      if (existing === undefined) {
        adminId = newId("adm");
        this.#db.prepare(
          `INSERT INTO admin_users (id, user_id, created_at, scopes_json)
           VALUES (?, ?, ?, ?)`,
        ).run(adminId, user.id, at, JSON.stringify(valid));
      } else {
        adminId = existing.id;
        this.#db.prepare(
          `UPDATE admin_users SET scopes_json = ?, disabled_at = NULL
           WHERE id = ?`,
        ).run(JSON.stringify(valid), adminId);
      }
      adminAudit(this.#db, now, {
        adminId,
        kind: existing === undefined ? "admin.granted" : "admin.scopes_set",
        details: { scopes: valid.join(","), by: "operator" },
      });
      securityAudit(this.#db, now, {
        userId: user.id,
        kind: "admin.granted",
        details: { scopes: valid.join(",") },
      });
      return this.#summary(adminId)!;
    });
    this.#logger?.info("admin.granted", {
      adminId: summary.adminId,
      scopes: summary.scopes.join(","),
    });
    return summary;
  }

  /**
   * Turns an admin off and ends its CLI sessions. The row stays for the
   * audit trail. Returns `false` if the user is no active admin.
   */
  disable(email: string): boolean {
    const now = this.#clock.now();
    const result = transaction(this.#db, () => {
      const row = this.#db.prepare(
        `SELECT a.id, a.user_id FROM admin_users a
         JOIN user_contacts c ON c.user_id = a.user_id
         WHERE c.kind = 'email' AND c.value_normalized = ?
           AND a.disabled_at IS NULL`,
      ).get(normalizeEmail(email)) as
        | { id: string; user_id: string }
        | undefined;
      if (row === undefined) return null;
      this.#db.prepare("UPDATE admin_users SET disabled_at = ? WHERE id = ?")
        .run(instantToDb(now), row.id);
      adminAudit(this.#db, now, {
        adminId: row.id,
        kind: "admin.disabled",
        details: { by: "operator" },
      });
      securityAudit(this.#db, now, {
        userId: row.user_id,
        kind: "admin.disabled",
      });
      return row;
    });
    if (result === null) return false;
    this.#sessions.revokeAdminSessions(result.user_id, "admin_disabled");
    this.#logger?.info("admin.disabled", { adminId: result.id });
    return true;
  }

  list(): AdminSummary[] {
    const rows = this.#db.prepare(
      "SELECT id FROM admin_users ORDER BY created_at, id",
    ).all() as unknown as { id: string }[];
    return rows.map((r) => this.#summary(r.id)!);
  }

  #summary(adminId: string): AdminSummary | null {
    const row = this.#db.prepare(
      `SELECT id, user_id, scopes_json, created_at, disabled_at
       FROM admin_users WHERE id = ?`,
    ).get(adminId) as
      | {
        id: string;
        user_id: string;
        scopes_json: string;
        created_at: string;
        disabled_at: string | null;
      }
      | undefined;
    if (row === undefined) return null;
    return {
      adminId: row.id,
      userId: row.user_id,
      scopes: parseScopes(row.scopes_json),
      createdAt: instantFromDb(row.created_at),
      disabledAt: row.disabled_at === null
        ? null
        : instantFromDb(row.disabled_at),
    };
  }

  // --- device codes ---

  /** A new code pair for a CLI that wants to sign in. Nothing is approved yet. */
  async startDevice(): Promise<DeviceStart> {
    const now = this.#clock.now();
    const at = instantToDb(now);
    const deviceCode = newSecret();
    const userCode = randomUserCode();
    const [deviceHash, userHash] = await Promise.all([
      hashSecret(deviceCode),
      hashSecret(normalizeUserCode(userCode)!),
    ]);
    const expiresAt = now.add(DEVICE_CODE_TTL);
    transaction(this.#db, () => {
      this.#db.prepare("DELETE FROM admin_device_codes WHERE expires_at <= ?")
        .run(at);
      const pending = this.#db.prepare(
        "SELECT COUNT(*) AS n FROM admin_device_codes WHERE consumed_at IS NULL",
      ).get() as { n: number };
      if (pending.n >= MAX_PENDING) throw new AdminError("too_many_pending");
      this.#db.prepare(
        `INSERT INTO admin_device_codes (id, device_hash, user_hash, created_at,
           expires_at) VALUES (?, ?, ?, ?, ?)`,
      ).run(newId("adc"), deviceHash, userHash, at, instantToDb(expiresAt));
    });
    return {
      deviceCode,
      userCode,
      expiresAt,
      interval: DEVICE_POLL_INTERVAL,
    };
  }

  /**
   * An active admin approves the code that the CLI shows. The caller has
   * checked that the request came with a fresh passkey or email code.
   */
  async approveDevice(
    userId: string,
    userCode: string,
    by: "step_up" | "operator" = "step_up",
  ): Promise<void> {
    const now = this.#clock.now();
    const adminId = adminIdOf(this.#db, userId);
    if (adminId === null) {
      securityAudit(this.#db, now, { userId, kind: "admin.denied" });
      throw new AdminError("not_admin");
    }
    const normalized = normalizeUserCode(userCode);
    const hash = normalized === null ? null : await hashSecret(normalized);
    const outcome = transaction(this.#db, () => {
      const row = hash === null ? undefined : this.#db.prepare(
        `SELECT id, expires_at, approved_at, consumed_at
         FROM admin_device_codes WHERE user_hash = ?`,
      ).get(hash) as {
        id: string;
        expires_at: string;
        approved_at: string | null;
        consumed_at: string | null;
      } | undefined;
      if (
        row === undefined || row.approved_at !== null ||
        row.consumed_at !== null
      ) {
        securityAudit(this.#db, now, {
          userId,
          kind: "admin.device_code_invalid",
        });
        return "device_code_invalid" as const;
      }
      if (Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0) {
        return "device_expired" as const;
      }
      this.#db.prepare(
        `UPDATE admin_device_codes SET approved_at = ?, approved_by = ?
         WHERE id = ?`,
      ).run(instantToDb(now), adminId, row.id);
      adminAudit(this.#db, now, {
        adminId,
        kind: "admin.device_approved",
        details: { codeId: row.id, by },
      });
      return "ok" as const;
    });
    if (outcome !== "ok") throw new AdminError(outcome);
    this.#logger?.info("admin.device_approved", { adminId });
  }

  /**
   * The operator approves a code for the active admin with this address, from
   * a shell on the server. That is stronger than a step-up, and it is the way
   * in while no client can sign an admin in. It is audited as `by: operator`.
   */
  async approveAsOperator(email: string, userCode: string): Promise<void> {
    const row = this.#db.prepare(
      `SELECT a.user_id FROM admin_users a
       JOIN user_contacts c ON c.user_id = a.user_id
       WHERE c.kind = 'email' AND c.value_normalized = ?
         AND a.disabled_at IS NULL`,
    ).get(normalizeEmail(email)) as { user_id: string } | undefined;
    if (row === undefined) throw new AdminError("not_admin");
    await this.approveDevice(row.user_id, userCode, "operator");
  }

  /**
   * The CLI asks whether its code was approved. An approved code is traded
   * once for an admin session. Polling faster than the interval is refused.
   */
  async pollDevice(deviceCode: string): Promise<AdminToken> {
    const now = this.#clock.now();
    const hash = await hashSecret(deviceCode);
    interface Row {
      id: string;
      expires_at: string;
      last_polled_at: string | null;
      approved_at: string | null;
      approved_by: string | null;
      consumed_at: string | null;
    }
    const taken = transaction(this.#db, () => {
      const row = this.#db.prepare(
        `SELECT id, expires_at, last_polled_at, approved_at, approved_by,
                consumed_at FROM admin_device_codes WHERE device_hash = ?`,
      ).get(hash) as Row | undefined;
      if (
        row === undefined || row.consumed_at !== null ||
        Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0
      ) {
        return "device_expired" as const;
      }
      const slow = row.last_polled_at !== null &&
        Temporal.Instant.compare(
            instantFromDb(row.last_polled_at).add(DEVICE_POLL_INTERVAL),
            now,
          ) > 0;
      this.#db.prepare(
        "UPDATE admin_device_codes SET last_polled_at = ? WHERE id = ?",
      ).run(instantToDb(now), row.id);
      if (slow) return "device_slow_down" as const;
      if (row.approved_at === null || row.approved_by === null) {
        return "device_pending" as const;
      }
      this.#db.prepare(
        `UPDATE admin_device_codes SET consumed_at = ? WHERE id = ?`,
      ).run(instantToDb(now), row.id);
      const admin = this.#db.prepare(
        `SELECT user_id, scopes_json FROM admin_users
         WHERE id = ? AND disabled_at IS NULL`,
      ).get(row.approved_by) as
        | { user_id: string; scopes_json: string }
        | undefined;
      // The admin was disabled between approval and the poll.
      if (admin === undefined) return "device_expired" as const;
      return { row, adminId: row.approved_by, admin };
    });
    if (typeof taken === "string") throw new AdminError(taken);

    const scopes = parseScopes(taken.admin.scopes_json);
    let session: IssuedAdminSession;
    try {
      session = await this.#sessions.createAdminSession(taken.admin.user_id);
    } catch {
      throw new AdminError("device_expired");
    }
    adminAudit(this.#db, now, {
      adminId: taken.adminId,
      kind: "admin.session_issued",
      details: { sessionId: session.sessionId, codeId: taken.row.id },
    });
    this.#logger?.info("admin.session_issued", { adminId: taken.adminId });
    return {
      accessToken: session.accessToken,
      accessExpiresAt: session.accessExpiresAt,
      scopes,
    };
  }

  /** Ends the admin CLI session of a request. */
  logout(userId: string, sessionId: string): void {
    this.#sessions.revokeAdminSessions(userId, "admin_logout", sessionId);
    const adminId = adminIdOf(this.#db, userId);
    if (adminId !== null) {
      adminAudit(this.#db, this.#clock.now(), {
        adminId,
        kind: "admin.session_ended",
        details: { sessionId },
      });
    }
  }
}
