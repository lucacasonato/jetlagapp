// Account deletion (05 §5.6). Two parts, both driven by `data-inventory.ts`.
//
// 0. Before that, `deleteAccount` revokes the Apple refresh tokens of the
//    account (`revokeAppleTokens`), because they are stored in the identity
//    rows that the transaction deletes.
// 1. `deleteAccount` runs in one `main.db` transaction: sessions are revoked,
//    the user row becomes a tombstone, credentials and contacts go, the media
//    is marked deleted, and the deletion job is queued. When it returns, the
//    person can no longer sign in and nothing in `main.db` says who they were.
// 2. The `account.delete` job removes the files from the bucket, clears
//    `ephemeral.db` (location, outboxes) and sends the confirmation email.
//    Every step can run again, so a crash or a failing bucket only delays it.
//    It runs at once and retries with a backoff of at most one hour, so it
//    finishes well inside the 24 hours the spec gives.
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@jetlag/time";
import { instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import {
  type IdentityProvider,
  IdentityRejectedError,
} from "../drivers/identity.ts";
import type { Mailer } from "../drivers/mailer.ts";
import type { ObjectStorage } from "../drivers/s3.ts";
import { enqueueJob, type Job } from "../jobs/runner.ts";
import type { Logger } from "../log.ts";
import { thumbKey } from "../media/keys.ts";
import { sendAccountMail } from "./account-mail.ts";
import { openAppleToken } from "./apple-token.ts";
import {
  paramsIn,
  type RuleParam,
  rulesFor,
  ruleSql,
} from "./data-inventory.ts";
import type { SessionService } from "./sessions.ts";
import { newId } from "./tokens.ts";

export const DELETE_JOB = "account.delete";

/** The deletion job's payload. The email address lives here and nowhere else. */
export interface DeleteJobPayload {
  userId: string;
  /** Primary verified email, for the confirmation. `null` if there was none. */
  email: string | null;
  locale: string;
  deviceIds: string[];
  contactIds: string[];
}

/** Why a job cannot finish. The runner retries it. */
export class AccountDataError extends Error {
  constructor(
    readonly code: "storage_unavailable" | "user_missing",
  ) {
    super(code);
    this.name = "AccountDataError";
  }
}

export interface DeletionDeps {
  main: DatabaseSync;
  ephemeral: DatabaseSync;
  clock: Clock;
  sessions: SessionService;
  mailer: Mailer;
  /** The bucket for media and exports. Without it, only a user without files can be deleted. */
  storage?: ObjectStorage | undefined;
  logger?: Logger | undefined;
  /**
   * Leaves every lobby the user is in, handing an owned lobby to another
   * member (`RoomService.leaveLobbies`). Runs in the deletion transaction.
   */
  leaveLobbies?: ((userId: string) => number) | undefined;
  /** Revokes Apple refresh tokens. Without it they can't be revoked. */
  identity?: IdentityProvider | undefined;
  /** `AUTH_SECRET`, the key the Apple refresh tokens are sealed with. */
  tokenKey?: string | undefined;
  /** Waits between revoke attempts. Defaults to a timer. For tests. */
  sleep?: ((duration: Temporal.Duration) => Promise<void>) | undefined;
}

/** Tries per Apple token. The last failure is recorded and deletion goes on. */
export const REVOKE_ATTEMPTS = 3;
/** Wait before the second try. Each wait is four times the one before. */
export const REVOKE_BACKOFF = Temporal.Duration.from({ milliseconds: 500 });

/** What happened to the Apple tokens of an account, for the audit log. */
interface RevokeOutcome {
  /** Tokens that were stored. */
  tokens: number;
  /** Set when at least one could not be revoked. */
  failure?: { reason: string; attempts: number };
}

type Params = Partial<Record<RuleParam, string>>;

/** Runs the rules of one database and phase. Each statement gets what it uses. */
export function applyRules(
  db: DatabaseSync,
  database: "main" | "ephemeral",
  phase: "tx" | "job",
  params: Params,
): void {
  for (const rule of rulesFor(database, phase)) {
    const sql = ruleSql(rule, phase);
    if (sql === undefined) continue;
    const bound: Record<string, string> = {};
    for (const name of paramsIn(sql)) {
      const value = params[name];
      if (value === undefined) throw new Error(`rule needs $${name}`);
      bound[name] = value;
    }
    db.prepare(sql).run(bound);
  }
}

interface UserRow {
  id: string;
  locale: string;
  deleted_at: string | null;
}

interface AppleTokenRow {
  id: string;
  apple_refresh_token_sealed: string;
  apple_client_id: string | null;
}

/**
 * Revokes the Apple refresh tokens of the user (05 §5.6). A token Apple is
 * busy with is tried `REVOKE_ATTEMPTS` times, with a growing wait. A token
 * that can't be revoked then, or can't be read, is reported and does not stop
 * the deletion: the person asked to be gone, and Apple's side can still be
 * undone in their Apple ID settings. A rejected request is not retried.
 */
async function revokeAppleTokens(
  deps: DeletionDeps,
  userId: string,
): Promise<RevokeOutcome> {
  const rows = deps.main.prepare(
    `SELECT id, apple_refresh_token_sealed, apple_client_id
     FROM oauth_identities
     WHERE user_id = ? AND provider = 'apple'
       AND apple_refresh_token_sealed IS NOT NULL`,
  ).all(userId) as unknown as AppleTokenRow[];
  const outcome: RevokeOutcome = { tokens: rows.length };
  if (rows.length === 0) return outcome;
  const fail = (reason: string, attempts: number) => {
    outcome.failure ??= { reason, attempts };
  };
  const { identity, tokenKey } = deps;
  if (identity === undefined || tokenKey === undefined) {
    fail("not_configured", 0);
    return outcome;
  }
  const sleep = deps.sleep ??
    ((d: Temporal.Duration) =>
      new Promise<void>((resolve) =>
        setTimeout(resolve, d.total({ unit: "milliseconds" }))
      ));
  for (const row of rows) {
    const token = await openAppleToken(
      tokenKey,
      row.id,
      row.apple_refresh_token_sealed,
    );
    if (token === null || row.apple_client_id === null) {
      fail("unreadable", 0);
      continue;
    }
    let wait = REVOKE_BACKOFF;
    for (let attempt = 1;; attempt++) {
      try {
        await identity.revoke("apple", token, {
          clientId: row.apple_client_id,
        });
        break;
      } catch (error) {
        const rejected = error instanceof IdentityRejectedError;
        const reason = rejected ? "rejected" : "unavailable";
        if (rejected || attempt >= REVOKE_ATTEMPTS) {
          fail(reason, attempt);
          break;
        }
        deps.logger?.warn("account.apple_revoke_retry", {
          userId,
          attempt,
          reason,
        });
        await sleep(wait);
        wait = Temporal.Duration.from({
          milliseconds: wait.total({ unit: "milliseconds" }) * 4,
        });
      }
    }
  }
  return outcome;
}

/**
 * Deletes the account of `userId`. Returns `null` for a user that does not
 * exist or is deleted already.
 */
export async function deleteAccount(
  deps: DeletionDeps,
  userId: string,
): Promise<{ deletedAt: Temporal.Instant } | null> {
  const { main } = deps;
  const now = deps.clock.now();

  const existing = main.prepare(
    "SELECT deleted_at FROM users WHERE id = ?",
  ).get(userId) as { deleted_at: string | null } | undefined;
  if (existing === undefined || existing.deleted_at !== null) return null;
  // Before the identities (and the tokens in them) are deleted below.
  const apple = await revokeAppleTokens(deps, userId);

  const deleted = transaction(main, () => {
    const user = main.prepare(
      "SELECT id, locale, deleted_at FROM users WHERE id = ?",
    ).get(userId) as UserRow | undefined;
    if (user === undefined || user.deleted_at !== null) return false;

    const devices = main.prepare("SELECT id FROM devices WHERE user_id = ?")
      .all(userId) as { id: string }[];
    const contacts = main.prepare(
      "SELECT id, kind, value_normalized FROM user_contacts WHERE user_id = ?",
    ).all(userId) as { id: string; kind: string; value_normalized: string }[];
    const email = main.prepare(
      `SELECT value_normalized FROM user_contacts
       WHERE user_id = ? AND kind = 'email' AND verified_at IS NOT NULL
       ORDER BY is_primary DESC, id LIMIT 1`,
    ).get(userId) as { value_normalized: string } | undefined;
    const payload: DeleteJobPayload = {
      userId,
      email: email?.value_normalized ?? null,
      locale: user.locale,
      deviceIds: devices.map((d) => d.id),
      contactIds: contacts.map((c) => c.id),
    };

    // Lobbies lose the member and their invites first; started rooms keep the
    // roster, where the id is a pseudonym.
    deps.leaveLobbies?.(userId);
    // Closes sockets and drops push tokens through the revoke listeners.
    deps.sessions.revokeAll(userId, { reason: "account" });
    applyRules(main, "main", "tx", {
      userId,
      now: instantToDb(now),
      deviceIds: JSON.stringify(payload.deviceIds),
      contactIds: JSON.stringify(payload.contactIds),
      contactValues: JSON.stringify(contacts.map((c) => c.value_normalized)),
    });
    const audit = (kind: string, details: object) =>
      main.prepare(
        `INSERT INTO security_audit (id, at, user_id, kind, ip_prefix, details_json)
         VALUES (?, ?, ?, ?, NULL, ?)`,
      ).run(
        newId("aud"),
        instantToDb(now),
        userId,
        kind,
        JSON.stringify(details),
      );
    if (apple.failure !== undefined) {
      audit("account.apple_revoke_failed", {
        tokens: apple.tokens,
        reason: apple.failure.reason,
        attempts: apple.failure.attempts,
      });
    } else if (apple.tokens > 0) {
      audit("account.apple_revoked", { tokens: apple.tokens });
    }
    audit("account.deleted", {});
    enqueueJob(main, { kind: DELETE_JOB, payload, runAt: now });
    return true;
  });
  if (!deleted) return null;
  deps.logger?.info("account.deleted", { userId });
  if (apple.failure !== undefined) {
    deps.logger?.warn("account.apple_revoke_failed", {
      userId,
      tokens: apple.tokens,
      reason: apple.failure.reason,
      attempts: apple.failure.attempts,
    });
  } else if (apple.tokens > 0) {
    deps.logger?.info("account.apple_revoked", {
      userId,
      tokens: apple.tokens,
    });
  }
  return { deletedAt: now };
}

/** After this many failed runs the confirmation email is skipped, not retried. */
const MAIL_ATTEMPTS = 8;

/** Handler of the `account.delete` job. */
export async function runDeletionJob(
  deps: DeletionDeps,
  job: Job,
): Promise<void> {
  const payload = job.payload as DeleteJobPayload;
  const { main, ephemeral } = deps;

  const deletedMedia = await deleteMediaObjects(deps, payload.userId);
  await deleteExportArchives(deps, payload.userId);
  applyRules(main, "main", "job", { userId: payload.userId });
  applyRules(ephemeral, "ephemeral", "job", {
    userId: payload.userId,
    deviceIds: JSON.stringify(payload.deviceIds),
    contactIds: JSON.stringify(payload.contactIds),
  });

  if (payload.email !== null) {
    try {
      await sendAccountMail(
        deps.mailer,
        "deleted",
        payload.email,
        payload.locale,
      );
    } catch (error) {
      if (job.attempt < MAIL_ATTEMPTS) throw error;
      // The data is gone. The email is a courtesy and must not hold the job.
      deps.logger?.warn("account.mail_failed", {
        template: "deleted",
        errorName: error instanceof Error ? error.name : "Error",
      });
    }
  }
  deps.logger?.info("account.delete_done", {
    userId: payload.userId,
    media: deletedMedia,
  });
}

interface MediaRow {
  id: string;
  bucket_key: string | null;
  multipart_upload_id: string | null;
  derived_keys_json: string | null;
}

/** Removes the originals and derivatives of the user's media. Returns the count. */
async function deleteMediaObjects(
  deps: DeletionDeps,
  userId: string,
): Promise<number> {
  const rows = deps.main.prepare(
    `SELECT id, bucket_key, multipart_upload_id, derived_keys_json
     FROM media_objects
     WHERE owner_user_id = ? AND (bucket_key IS NOT NULL
       OR multipart_upload_id IS NOT NULL OR derived_keys_json IS NOT NULL)`,
  ).all(userId) as unknown as MediaRow[];
  if (rows.length === 0) return 0;
  const { storage } = deps;
  if (storage === undefined) throw new AccountDataError("storage_unavailable");

  for (const row of rows) {
    if (row.bucket_key !== null && row.multipart_upload_id !== null) {
      await storage.abortMultipartUpload(
        row.bucket_key,
        row.multipart_upload_id,
      );
    }
    const keys = new Set<string>();
    if (row.bucket_key !== null) keys.add(row.bucket_key);
    // The preview is uploaded before the file and may be all there is.
    keys.add(thumbKey(row.id));
    if (row.derived_keys_json !== null) {
      const derived = JSON.parse(row.derived_keys_json) as Record<
        string,
        string
      >;
      for (const key of Object.values(derived)) keys.add(key);
    }
    for (const key of keys) await storage.delete(key);
  }
  // The rows are cleared by the `media_objects` rule, once every object is gone.
  return rows.length;
}

async function deleteExportArchives(
  deps: DeletionDeps,
  userId: string,
): Promise<void> {
  const rows = deps.main.prepare(
    "SELECT bucket_key FROM data_exports WHERE user_id = ? AND bucket_key IS NOT NULL",
  ).all(userId) as { bucket_key: string }[];
  if (rows.length === 0) return;
  if (deps.storage === undefined) {
    throw new AccountDataError("storage_unavailable");
  }
  for (const row of rows) await deps.storage.delete(row.bucket_key);
}
