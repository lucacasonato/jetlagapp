// The security audit trail (05 §5.5, §9.3). `details` never holds codes,
// tokens or email addresses. Anonymous events name the address by a keyed hash.
import type { DatabaseSync } from "node:sqlite";
import { instantToDb } from "../db/time.ts";
import { newId } from "./tokens.ts";

export type AuditKind =
  | "email.code_sent"
  | "email.code_wrong"
  | "email.locked"
  | "email.verified"
  | "user.created"
  | "passkey.registered"
  | "passkey.signed_in"
  | "passkey.failed"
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
