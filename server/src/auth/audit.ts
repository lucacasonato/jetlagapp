// The security audit trail (05 §5.5, §9.3). `details` never holds codes,
// tokens or email addresses. Anonymous events name the address by a keyed hash.
import type { DatabaseSync } from "node:sqlite";
import { instantToDb } from "../db/time.ts";
import { newId } from "./tokens.ts";

export type AuditKind =
  | "email.code_sent"
  | "email.code_wrong"
  | "email.locked"
  | "email.breaker_tripped"
  | "email.verified"
  | "user.created"
  | "passkey.registered"
  | "passkey.signed_in"
  | "passkey.failed"
  | "passkey.step_up"
  | "email.step_up"
  | "rate_limit.hit";

export function writeAudit(
  db: DatabaseSync,
  entry: {
    at: Temporal.Instant;
    userId: string | null;
    kind: AuditKind;
    ipPrefix: string | null;
    details?: Record<string, string | number | boolean>;
  },
): void {
  db.prepare(
    `INSERT INTO security_audit (id, at, user_id, kind, ip_prefix, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    newId("aud"),
    instantToDb(entry.at),
    entry.userId,
    entry.kind,
    entry.ipPrefix,
    JSON.stringify(entry.details ?? {}),
  );
}

// Unlock and entitlement decisions (05 §6) and admin actions.
type Details = Record<string, string | number | boolean | null>;

export function securityAudit(
  db: DatabaseSync,
  at: Temporal.Instant,
  entry: {
    userId: string | null;
    kind: string;
    ipPrefix?: string | null;
    details?: Details;
  },
): void {
  db.prepare(
    `INSERT INTO security_audit (id, at, user_id, kind, ip_prefix, details_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    newId("aud"),
    instantToDb(at),
    entry.userId,
    entry.kind,
    entry.ipPrefix ?? null,
    JSON.stringify(entry.details ?? {}),
  );
}

/** The security audit is kept this long (05 §13). */
export const SECURITY_AUDIT_RETENTION: Temporal.Duration = Temporal.Duration
  .from({ hours: 365 * 24 });

/** Deletes security audit rows older than the retention. Returns how many. */
export function purgeSecurityAudit(
  db: DatabaseSync,
  now: Temporal.Instant,
): number {
  const result = db.prepare("DELETE FROM security_audit WHERE at < ?").run(
    instantToDb(now.subtract(SECURITY_AUDIT_RETENTION)),
  );
  return Number(result.changes);
}

export function adminAudit(
  db: DatabaseSync,
  at: Temporal.Instant,
  entry: { adminId: string; kind: string; details?: Details },
): void {
  db.prepare(
    `INSERT INTO admin_audit (id, at, admin_user_id, kind, details_json)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    newId("aud"),
    instantToDb(at),
    entry.adminId,
    entry.kind,
    JSON.stringify(entry.details ?? {}),
  );
}

/**
 * Admin audit rows are kept two years: longer than the security audit,
 * because they answer who changed what in the operator tools. The period is
 * the coordinator's decision for SEC-01b; 05 §13 does not state one. It is
 * recorded in the data inventory.
 */
export const ADMIN_AUDIT_RETENTION: Temporal.Duration = Temporal.Duration.from({
  hours: 2 * 365 * 24,
});

/** Deletes admin audit rows older than the retention. Returns how many. */
export function purgeAdminAudit(
  db: DatabaseSync,
  now: Temporal.Instant,
): number {
  const result = db.prepare("DELETE FROM admin_audit WHERE at < ?").run(
    instantToDb(now.subtract(ADMIN_AUDIT_RETENTION)),
  );
  return Number(result.changes);
}

/** The `admin_users` id of a user, or `null` if they are not an active admin. */
export function adminIdOf(db: DatabaseSync, userId: string): string | null {
  const row = db.prepare(
    "SELECT id FROM admin_users WHERE user_id = ? AND disabled_at IS NULL",
  ).get(userId) as { id: string } | undefined;
  return row?.id ?? null;
}
