// Deletion and export of an account's data (05 §5.6): the routes' service and
// the handlers of its jobs. The rules for what is deleted are in
// `data-inventory.ts`, the code in `deletion.ts` and `export.ts`.
import type { DataExport } from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";
import { transaction } from "../db/transaction.ts";
import { enqueueJob, type JobRunner } from "../jobs/runner.ts";
import {
  AccountDataError,
  DELETE_JOB,
  deleteAccount,
  type DeletionDeps,
  runDeletionJob,
} from "./deletion.ts";
import {
  DOWNLOAD_EXPIRY,
  EXPORT_EXPIRE_JOB,
  EXPORT_JOB,
  type ExportDeps,
  runExpireJob,
  runExportJob,
} from "./export.ts";

export { AccountDataError } from "./deletion.ts";

export type AccountDataOptions =
  & DeletionDeps
  & Pick<
    ExportDeps,
    "tempDir" | "fetch" | "viewerStreams" | "partSize"
  >;

interface ExportRow {
  id: string;
  status: "pending" | "ready" | "failed" | "expired";
  requested_at: string;
  expires_at: string | null;
  bucket_key: string | null;
}

export class AccountData {
  readonly #options: AccountDataOptions;

  constructor(options: AccountDataOptions) {
    this.#options = options;
  }

  /** Makes `jobs` run the work this service queues. */
  register(jobs: JobRunner): void {
    jobs.handle(DELETE_JOB, (job) => runDeletionJob(this.#options, job));
    jobs.handle(EXPORT_JOB, (job) => runExportJob(this.#options, job));
    jobs.handle(
      EXPORT_EXPIRE_JOB,
      (job) => runExpireJob(this.#options, job),
    );
  }

  /**
   * Deletes the account and queues the rest of the work. `null` for a user
   * that does not exist or is deleted.
   */
  deleteAccount(
    userId: string,
  ): Promise<{ deletedAt: Temporal.Instant } | null> {
    return deleteAccount(this.#options, userId);
  }

  /**
   * Starts an export, or returns the one that is pending or ready. Throws
   * `AccountDataError("storage_unavailable")` when the server has no bucket.
   */
  async requestExport(userId: string): Promise<DataExport> {
    const { main, clock } = this.#options;
    if (this.#options.storage === undefined) {
      throw new AccountDataError("storage_unavailable");
    }
    const now = clock.now();
    transaction(main, () => {
      const latest = this.#latest(userId);
      const status = latest && this.#state(latest, now);
      if (status === "pending" || status === "ready") return;
      const id = `exp_${crypto.randomUUID()}`;
      main.prepare(
        `INSERT INTO data_exports (id, user_id, status, requested_at)
         VALUES (?, ?, 'pending', ?)`,
      ).run(id, userId, instantToDb(now));
      enqueueJob(main, {
        kind: EXPORT_JOB,
        payload: { exportId: id, userId },
        runAt: now,
      });
    });
    return await this.exportStatus(userId);
  }

  /** The latest export, with a fresh download link when it is ready. */
  async exportStatus(userId: string): Promise<DataExport> {
    const now = this.#options.clock.now();
    const row = this.#latest(userId);
    if (row === undefined) {
      return {
        status: "none",
        requestedAt: null,
        expiresAt: null,
        download: null,
      };
    }
    const status = this.#state(row, now);
    let download: DataExport["download"] = null;
    if (status === "ready" && row.bucket_key !== null) {
      const { storage } = this.#options;
      if (storage === undefined) {
        throw new AccountDataError("storage_unavailable");
      }
      const url = await storage.presignGet(row.bucket_key, {
        expires: DOWNLOAD_EXPIRY,
      });
      download = { url: url.url, expiresAt: url.expiresAt };
    }
    return {
      status,
      requestedAt: instantFromDb(row.requested_at),
      expiresAt: row.expires_at === null ? null : instantFromDb(row.expires_at),
      download,
    };
  }

  #latest(userId: string): ExportRow | undefined {
    return this.#options.main.prepare(
      `SELECT id, status, requested_at, expires_at, bucket_key
       FROM data_exports WHERE user_id = ?
       ORDER BY requested_at DESC, id DESC LIMIT 1`,
    ).get(userId) as ExportRow | undefined;
  }

  /** A ready export whose time is up counts as expired before its job runs. */
  #state(row: ExportRow, now: Temporal.Instant): ExportRow["status"] {
    if (
      row.status === "ready" && row.expires_at !== null &&
      Temporal.Instant.compare(instantFromDb(row.expires_at), now) <= 0
    ) return "expired";
    return row.status;
  }
}
