// Release rows and channels of the live-update manifest (`app_bundles` and
// `bundle_channels` in main.db, 05 §1.5).
import type { DatabaseSync } from "node:sqlite";
import type { BundleChannel, RequiresNative } from "@jetlag/api";
import { instantFromDb, instantToDb } from "../db/time.ts";

export interface BundleRecord {
  bundleId: string;
  sha256: string;
  signature: string;
  requiresNative: RequiresNative;
  minServerApi: number;
  tag: string;
  commit: string;
  createdAt: Temporal.Instant;
}

export interface ChannelEntry {
  channel: BundleChannel;
  bundle: BundleRecord;
  rolloutPercent: number;
  addedAt: Temporal.Instant;
  frozenAt: Temporal.Instant | null;
  frozenReason: string | null;
}

interface EntryRow {
  channel: BundleChannel;
  bundle_id: string;
  rollout_percent: number;
  added_at: string;
  frozen_at: string | null;
  frozen_reason: string | null;
  sha256: string;
  signature: string;
  bridge_major: number;
  min_bridge_minor: number;
  min_build: number;
  min_server_api: number;
  tag: string;
  commit_sha: string;
  created_at: string;
}

const ENTRY_SQL = `SELECT c.channel, c.bundle_id, c.rollout_percent, c.added_at,
    c.frozen_at, c.frozen_reason, b.sha256, b.signature, b.bridge_major,
    b.min_bridge_minor, b.min_build, b.min_server_api, b.tag, b.commit_sha,
    b.created_at
  FROM bundle_channels c JOIN app_bundles b ON b.bundle_id = c.bundle_id`;

function fromRow(row: EntryRow): ChannelEntry {
  return {
    channel: row.channel,
    rolloutPercent: row.rollout_percent,
    addedAt: instantFromDb(row.added_at),
    frozenAt: row.frozen_at === null ? null : instantFromDb(row.frozen_at),
    frozenReason: row.frozen_reason,
    bundle: {
      bundleId: row.bundle_id,
      sha256: row.sha256,
      signature: row.signature,
      requiresNative: {
        bridgeMajor: row.bridge_major,
        minBridgeMinor: row.min_bridge_minor,
        minBuild: row.min_build,
      },
      minServerApi: row.min_server_api,
      tag: row.tag,
      commit: row.commit_sha,
      createdAt: instantFromDb(row.created_at),
    },
  };
}

export class BundleStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** The hash of the release row, or `null` if there is none. */
  sha256Of(bundleId: string): string | null {
    const row = this.#db.prepare(
      "SELECT sha256 FROM app_bundles WHERE bundle_id = ?",
    ).get(bundleId) as { sha256: string } | undefined;
    return row?.sha256 ?? null;
  }

  /** Inserts the release row. Does nothing if the id is taken. */
  insert(record: BundleRecord): boolean {
    const result = this.#db.prepare(
      `INSERT OR IGNORE INTO app_bundles (bundle_id, sha256, signature,
         bridge_major, min_bridge_minor, min_build, min_server_api, tag,
         commit_sha, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      record.bundleId,
      record.sha256,
      record.signature,
      record.requiresNative.bridgeMajor,
      record.requiresNative.minBridgeMinor,
      record.requiresNative.minBuild,
      record.minServerApi,
      record.tag,
      record.commit,
      instantToDb(record.createdAt),
    );
    return Number(result.changes) === 1;
  }

  /** Newest first. */
  channel(channel: BundleChannel): ChannelEntry[] {
    return (this.#db.prepare(
      `${ENTRY_SQL} WHERE c.channel = ?
       ORDER BY c.added_at DESC, c.bundle_id DESC`,
    ).all(channel) as unknown as EntryRow[]).map(fromRow);
  }

  entry(channel: BundleChannel, bundleId: string): ChannelEntry | null {
    const row = this.#db.prepare(
      `${ENTRY_SQL} WHERE c.channel = ? AND c.bundle_id = ?`,
    ).get(channel, bundleId) as EntryRow | undefined;
    return row === undefined ? null : fromRow(row);
  }

  /** Every channel entry of the bundle. */
  entriesOf(bundleId: string): ChannelEntry[] {
    return (this.#db.prepare(
      `${ENTRY_SQL} WHERE c.bundle_id = ?`,
    ).all(bundleId) as unknown as EntryRow[]).map(fromRow);
  }

  /** Puts the bundle on the channel. Does nothing if it is already there. */
  addToChannel(
    channel: BundleChannel,
    bundleId: string,
    rolloutPercent: number,
    now: Temporal.Instant,
  ): boolean {
    const result = this.#db.prepare(
      `INSERT OR IGNORE INTO bundle_channels
         (channel, bundle_id, rollout_percent, added_at)
       VALUES (?, ?, ?, ?)`,
    ).run(channel, bundleId, rolloutPercent, instantToDb(now));
    return Number(result.changes) === 1;
  }

  setRollout(
    channel: BundleChannel,
    bundleId: string,
    rolloutPercent: number,
  ): void {
    this.#db.prepare(
      `UPDATE bundle_channels SET rollout_percent = ?
       WHERE channel = ? AND bundle_id = ?`,
    ).run(rolloutPercent, channel, bundleId);
  }

  setFrozen(
    channel: BundleChannel,
    bundleId: string,
    frozen: { at: Temporal.Instant; reason: string } | null,
  ): void {
    this.#db.prepare(
      `UPDATE bundle_channels SET frozen_at = ?, frozen_reason = ?
       WHERE channel = ? AND bundle_id = ?`,
    ).run(
      frozen === null ? null : instantToDb(frozen.at),
      frozen?.reason ?? null,
      channel,
      bundleId,
    );
  }

  removeFromChannel(channel: BundleChannel, bundleId: string): boolean {
    const result = this.#db.prepare(
      "DELETE FROM bundle_channels WHERE channel = ? AND bundle_id = ?",
    ).run(channel, bundleId);
    return Number(result.changes) === 1;
  }
}
